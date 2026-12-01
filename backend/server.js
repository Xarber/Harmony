// SPDX-License-Identifier: AGPL-3.0-only
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import * as oidc from 'openid-client';

const issuer = 'https://id.xcenter.it';
const callbackPath = '/api/account/callback';
const transactionCookie = '__Host-harmony-transaction';
const idleSeconds = 14 * 24 * 60 * 60;
const sessionCookie = '__Host-harmony-session';
const opaque = () => randomBytes(32).toString('base64url');
const cookie = (name, value, seconds) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJSON(request, maximum) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError(415, 'Expected JSON.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > maximum) {
      request.resume();
      throw new RequestError(413, 'Content is too large.');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Invalid JSON.');
  }
}

export function createAccountServer({origin, clientID, authorize, exchange, refresh, upstream = fetch}) {
  const transactions = new Map();
  const sessions = new Map();
  const cleanup = () => {
    for (const map of [transactions, sessions]) {
      for (const [key, value] of map) if (value.expires <= Date.now()) map.delete(key);
    }
  };
  const timer = setInterval(cleanup, 60_000).unref();
  const server = createServer({requestTimeout: 30_000}, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const json = (status, payload) => {
      res.writeHead(status, {'Content-Type': 'application/json'});
      res.end(JSON.stringify(payload));
    };
    const redirect = (location) => {
      res.writeHead(303, {Location: location});
      res.end();
    };
    try {
      if (!req.url?.startsWith('/') || req.url.startsWith('//')) throw new RequestError(400, 'Invalid URL.');
      const url = new URL(req.url, origin);
      const cookies = new Map((req.headers.cookie ?? '').split(';').map(part => {
        const [name, value] = part.trim().split('=');
        return [name, value];
      }));
      const sessionID = cookies.get(sessionCookie);
      const session = sessions.get(sessionID);
      if (req.method !== 'GET' && req.headers.origin !== origin) {
        throw new RequestError(403, 'Request origin refused.');
      }

      if (req.method === 'POST' && url.pathname === '/api/account/start') {
        cleanup();
        const {files = false} = (await readJSON(req, 1024)) ?? {};
        if (typeof files !== 'boolean') throw new RequestError(400, 'Invalid permission request.');
        if (files && !session) throw new RequestError(401, 'Sign in before enabling Files.');
        const previous = cookies.get(transactionCookie);
        transactions.delete(previous);
        if (transactions.size >= 1000) throw new RequestError(503, 'Try signing in again shortly.');
        const id = opaque();
        const transaction = {
          expires: Date.now() + 600_000,
          state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(),
          scopes: files ? 'openid profile app_data files_write offline_access' : 'openid profile app_data offline_access',
          expectedSubject: files ? session.sub : undefined
        };
        const location = await authorize(transaction);
        transactions.set(id, transaction);
        res.setHeader('Set-Cookie', cookie(transactionCookie, id, 600));
        return json(200, {location: String(location)});
      }
      if (req.method === 'GET' && url.pathname === callbackPath) {
        const id = cookies.get(transactionCookie);
        const transaction = transactions.get(id);
        if (!transaction || transaction.expires <= Date.now() || url.searchParams.get('state') !== transaction.state) {
          return redirect('/app/?account=failed');
        }
        transactions.delete(id);
        res.setHeader('Set-Cookie', cookie(transactionCookie, '', 0));
        try {
          const verified = await exchange(url, transaction);
          if (!verified.sub || (transaction.expectedSubject && verified.sub !== transaction.expectedSubject)) {
            return redirect('/app/?account=failed');
          }
          const seconds = Math.min(3600, Math.floor(verified.expiresIn));
          if (!Number.isFinite(seconds) || seconds < 1) return redirect('/app/?account=failed');
          cleanup();
          if (sessions.size >= 5000) return redirect('/app/?account=failed');
          const newID = opaque();
          sessions.delete(sessionID);
          const lifetime = verified.refreshToken ? idleSeconds : seconds;
          sessions.set(newID, {...verified, accessExpires: Date.now() + seconds * 1000, expires: Date.now() + lifetime * 1000});
          res.setHeader('Set-Cookie', [cookie(transactionCookie, '', 0), cookie(sessionCookie, newID, lifetime)]);
          return redirect('/app/?account=connected');
        } catch {
          return redirect('/app/?account=failed');
        }
      }
      if (req.method === 'POST' && url.pathname === '/api/account/logout') {
        sessions.delete(sessionID);
        transactions.delete(cookies.get(transactionCookie));
        res.setHeader('Set-Cookie', [cookie(sessionCookie, '', 0), cookie(transactionCookie, '', 0)]);
        return json(200, {signedIn: false});
      }

      if (session?.expires <= Date.now()) sessions.delete(sessionID);
      let active = sessions.get(sessionID);
      if (active?.refreshToken && refresh && active.accessExpires - Date.now() < 60_000) {
        const current = active;
        current.renewal ??= (async () => {
          try {
            const renewed = await refresh(current);
            if (!renewed.refreshToken || !Number.isFinite(renewed.expiresIn) || renewed.expiresIn <= 0) {
              throw new Error('Invalid renewal.');
            }
            if (sessions.get(sessionID) !== current) return;
            Object.assign(current, renewed, {
              accessExpires: Date.now() + renewed.expiresIn * 1000,
              expires: Date.now() + idleSeconds * 1000
            });
          } catch {
            if (sessions.get(sessionID) === current) sessions.delete(sessionID);
          } finally {
            delete current.renewal;
          }
        })();
        await current.renewal;
        active = sessions.get(sessionID);
        if (active) res.setHeader('Set-Cookie', cookie(sessionCookie, sessionID, idleSeconds));
      }
      if (req.method === 'GET' && url.pathname === '/api/account') {
        return json(200, active ? {signedIn: true, name: active.name, files: active.scopes.includes('files_write')} : {signedIn: false});
      }

      const collection = /^\/api\/account\/sync\/(settings|records)$/.exec(url.pathname)?.[1];
      const upload = req.method === 'POST' && url.pathname === '/api/account/files';
      if (!upload && !(collection && ['GET', 'PUT'].includes(req.method))) throw new RequestError(404, 'Route unavailable.');
      if (!active) throw new RequestError(401, 'Sign in to X-Center ID.');
      const scope = upload ? 'files_write' : 'app_data';
      if (!active.scopes.includes(scope)) throw new RequestError(403, 'X-Center ID permission is required.');

      const headers = {Authorization: `Bearer ${active.accessToken}`};
      let body;
      if (upload) {
        const {name, content} = (await readJSON(req, 14_000_000)) ?? {};
        if (typeof name !== 'string' || !name.trim() || name.length > 200 || /[\\/\x00-\x1f]/.test(name) ||
            typeof content !== 'string' || !content || Buffer.from(content, 'base64').toString('base64') !== content) {
          throw new RequestError(400, 'Invalid file name or contents.');
        }
        body = JSON.stringify({name, content});
      } else if (req.method === 'PUT') {
        if (!/^"(0|[1-9][0-9]*)"$/.test(req.headers['if-match'] ?? '')) {
          throw new RequestError(428, 'Load the current revision before saving.');
        }
        const data = await readJSON(req, 59_000);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new RequestError(400, 'Invalid sync record.');
        headers['If-Match'] = req.headers['if-match'];
        body = JSON.stringify({data, public: false});
      }
      if (body) headers['Content-Type'] = 'application/json';
      const path = upload ? '/v1/files' : `/v1/apps/${encodeURIComponent(clientID)}/data/harmony/${collection}`;
      const reply = await upstream(issuer + path, {method: req.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(25_000)});
      if (!reply.ok) {
        if (reply.status === 401) sessions.delete(sessionID);
        const status = [401, 403, 404, 409, 412, 413, 429].includes(reply.status) ? reply.status : 502;
        throw new RequestError(status, 'X-Center ID could not complete this operation.');
      }
      if (upload || req.method === 'PUT') return json(200, {saved: true});
      const record = await reply.json();
      if (!Number.isSafeInteger(record.revision) || record.revision < 1) throw new RequestError(502, 'Invalid sync revision.');
      return json(200, {data: record.data, revision: record.revision});
    } catch (error) {
      json(error instanceof RequestError ? error.status : 502, {error: error instanceof RequestError ? error.message : 'Account service unavailable.'});
    }
  });
  server.on('close', () => clearInterval(timer));
  return server;
}

async function start() {
  const {HARMONY_XID_CLIENT_ID: clientID, HARMONY_XID_CLIENT_SECRET: secret} = process.env;
  const origin = process.env.HARMONY_ORIGIN ?? 'https://harmony.xcenter.it';
  const parsed = new URL(origin);
  if (parsed.protocol !== 'https:' || parsed.origin !== origin || !clientID || !secret) {
    throw new Error('Account service configuration is incomplete.');
  }
  const config = await oidc.discovery(new URL(issuer), clientID, secret, oidc.ClientSecretBasic(secret));
  const metadata = config.serverMetadata();
  if (metadata.issuer !== issuer || ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'userinfo_endpoint']
    .some(key => new URL(metadata[key]).origin !== issuer)) throw new Error('Unexpected X-Center ID issuer metadata.');
  oidc.enableNonRepudiationChecks(config);
  const account = createAccountServer({
    origin, clientID,
    authorize: async transaction => oidc.buildAuthorizationUrl(config, {
      redirect_uri: origin + callbackPath, scope: transaction.scopes,
      state: transaction.state, nonce: transaction.nonce, code_challenge_method: 'S256',
      code_challenge: await oidc.calculatePKCECodeChallenge(transaction.verifier),
      prompt: 'consent'
    }),
    refresh: async session => {
      const tokens = await oidc.refreshTokenGrant(config, session.refreshToken);
      return {accessToken: tokens.access_token, refreshToken: tokens.refresh_token,
        scopes: tokens.scope ? tokens.scope.split(/\s+/) : session.scopes, expiresIn: tokens.expires_in};
    },
    exchange: async (url, transaction) => {
      const tokens = await oidc.authorizationCodeGrant(config, url, {
        expectedState: transaction.state, expectedNonce: transaction.nonce, pkceCodeVerifier: transaction.verifier
      });
      const {sub} = tokens.claims();
      const profile = await oidc.fetchUserInfo(config, tokens.access_token, sub);
      const scopes = (tokens.scope ?? 'openid').split(/\s+/);
      return {sub, name: profile.name ?? profile.preferred_username ?? 'X-Center ID',
        accessToken: tokens.access_token, refreshToken: tokens.refresh_token, scopes, expiresIn: tokens.expires_in};
    }
  });
  account.listen(8788, '127.0.0.1');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch(() => {
    process.stderr.write('Harmony account service could not start. Check configuration and issuer reachability.\n');
    process.exitCode = 1;
  });
}
