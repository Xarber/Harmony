// SPDX-License-Identifier: AGPL-3.0-only
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import * as oidc from 'openid-client';

const issuer = 'https://id.xcenter.it';
const callbackPath = '/api/account/callback';
const transactionCookie = '__Host-harmony-transaction';
const idleSeconds = 14 * 24 * 60 * 60;
const sessionCookie = '__Host-harmony-session';
const opaque = () => randomBytes(32).toString('base64url');
const pictureLimit = 2_000_000;

export function normalizedProfile(claims) {
  const field = key => typeof claims[key] === 'string' ? claims[key].trim().slice(0, 250) : '';
  const givenName = field('given_name');
  const familyName = field('family_name');
  const username = field('preferred_username');
  let picture;
  try {
    const url = new URL(claims.picture);
    if (url.origin === issuer && !url.username && !url.password) picture = url.href;
  } catch { /* Missing or invalid profile photo. */ }
  return {
    name: [givenName, familyName].filter(Boolean).join(' ') || field('name') || username || 'X-Center ID',
    givenName, familyName, username, picture,
    verified: claims.xcenter_verified === true, administrator: claims.xcenter_admin === true
  };
}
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
  const pickups = new Map();
  const sessions = new Map();
  const cleanup = () => {
    for (const map of [transactions, pickups, sessions]) {
      for (const [key, value] of map) if (value.expires <= Date.now()) map.delete(key);
    }
  };
  const createSession = (verified, previousSession) => {
    const seconds = Math.min(3600, Math.floor(verified.expiresIn));
    if (!verified.sub || !Number.isFinite(seconds) || seconds < 1 || sessions.size >= 5000) return null;
    const id = opaque();
    const lifetime = verified.refreshToken ? idleSeconds : seconds;
    sessions.delete(previousSession);
    sessions.set(id, {...verified, binding: opaque(), accessExpires: Date.now() + seconds * 1000, expires: Date.now() + lifetime * 1000});
    return {id, lifetime};
  };
  const transactionFor = (files, session) => ({
    expires: Date.now() + 600_000,
    state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier(),
    scopes: files ? 'openid profile app_data files_write offline_access' : 'openid profile app_data offline_access',
    expectedSubject: files ? session.sub : undefined
  });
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
      const bearer = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
      const sessionID = bearer ?? cookies.get(sessionCookie);
      const nativeRequest = req.headers.origin === undefined && !req.headers['sec-fetch-site'] &&
        (bearer || /^\/api\/account\/native\/(start|pickup|cancel)$/.test(url.pathname));
      const session = sessions.get(sessionID);
      if (req.method !== 'GET' && req.headers.origin !== origin && !nativeRequest) {
        throw new RequestError(403, 'Request origin refused.');
      }

      if (req.method === 'POST' && url.pathname === '/api/account/native/start' && nativeRequest && !cookies.get(sessionCookie)) {
        cleanup();
        const {challenge, files = false} = (await readJSON(req, 1024)) ?? {};
        if (typeof challenge !== 'string' || !/^[\w-]{43}$/.test(challenge) || typeof files !== 'boolean') {
          throw new RequestError(400, 'Invalid native request.');
        }
        if (files && (!session || session.expires <= Date.now())) throw new RequestError(401, 'Sign in before enabling Files.');
        if (pickups.size >= 1000) throw new RequestError(503, 'Try again shortly.');
        const id = opaque();
        const transaction = transactionFor(files, session);
        pickups.set(id, {challenge, transaction, previousSession: bearer, expires: transaction.expires});
        return json(200, {id, location: origin + '/api/account/native/browser?id=' + id});
      }
      if (req.method === 'GET' && url.pathname === '/api/account/native/browser') {
        const id = url.searchParams.get('id');
        const pickup = pickups.get(id);
        if (!pickup || pickup.opened || pickup.expires <= Date.now() || transactions.size >= 1000) {
          throw new RequestError(400, 'Start sign-in again from Harmony.');
        }
        pickup.opened = true;
        const transactionID = opaque();
        const location = await authorize(pickup.transaction);
        transactions.set(transactionID, {...pickup.transaction, nativeID: id});
        res.setHeader('Set-Cookie', cookie(transactionCookie, transactionID, 600));
        return redirect(String(location));
      }
      const nativeAction = /^\/api\/account\/native\/(pickup|cancel)$/.exec(url.pathname)?.[1];
      if (req.method === 'POST' && nativeRequest && nativeAction && !cookies.get(sessionCookie)) {
        const {id, verifier} = (await readJSON(req, 1024)) ?? {};
        const pickup = pickups.get(id);
        if (!pickup || pickup.expires <= Date.now() || typeof verifier !== 'string' || !/^[\w-]{43}$/.test(verifier)) {
          throw new RequestError(404, 'Sign-in request unavailable.');
        }
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (!timingSafeEqual(Buffer.from(challenge), Buffer.from(pickup.challenge))) {
          throw new RequestError(404, 'Sign-in request unavailable.');
        }
        if (nativeAction === 'cancel') {
          pickups.delete(id);
          return json(200, {canceled: true});
        }
        if (!pickup.result && !pickup.failed) return json(202, {pending: true});
        pickups.delete(id);
        if (pickup.failed || (pickup.transaction.expectedSubject && !sessions.has(pickup.previousSession))) {
          throw new RequestError(401, 'Sign-in did not complete.');
        }
        const connected = createSession(pickup.result, pickup.previousSession);
        if (!connected) throw new RequestError(401, 'Sign-in did not complete.');
        return json(200, {session: connected.id, remember: Boolean(pickup.result.refreshToken)});
      }
      if (req.method === 'POST' && url.pathname === '/api/account/start' && req.headers.origin === origin) {
        cleanup();
        const {files = false} = (await readJSON(req, 1024)) ?? {};
        if (typeof files !== 'boolean') throw new RequestError(400, 'Invalid permission request.');
        if (files && (!session || session.expires <= Date.now())) throw new RequestError(401, 'Sign in before enabling Files.');
        transactions.delete(cookies.get(transactionCookie));
        if (transactions.size >= 1000) throw new RequestError(503, 'Try signing in again shortly.');
        const id = opaque();
        const transaction = transactionFor(files, session);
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
        const pickup = pickups.get(transaction.nativeID);
        const finishNative = (success) => {
          res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
          res.end(success
            ? '<!doctype html><title>Harmony</title><p>Sign-in complete. Return to Harmony.</p>'
            : '<!doctype html><title>Harmony</title><p>Sign-in did not complete. Return to Harmony and try again.</p>');
        };
        try {
          if (transaction.nativeID && (!pickup || pickup.expires <= Date.now())) return finishNative(false);
          const verified = await exchange(url, transaction);
          if (!verified.sub || (transaction.expectedSubject && verified.sub !== transaction.expectedSubject)) {
            throw new RequestError(401, 'Account does not match.');
          }
          if (pickup) {
            if (pickups.get(transaction.nativeID) !== pickup) return finishNative(false);
            pickup.result = verified;
            return finishNative(true);
          }
          cleanup();
          const connected = createSession(verified, sessionID);
          if (!connected) return redirect('/app/?account=failed');
          res.setHeader('Set-Cookie', [cookie(transactionCookie, '', 0), cookie(sessionCookie, connected.id, connected.lifetime)]);
          return redirect('/app/?account=connected');
        } catch {
          if (pickup) {
            pickup.failed = true;
            return finishNative(false);
          }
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
        if (active && !bearer) res.setHeader('Set-Cookie', cookie(sessionCookie, sessionID, idleSeconds));
      }
      if (req.method === 'GET' && url.pathname === '/api/account') {
        if (!active) return json(200, {signedIn: false});
        const {picture, ...profile} = active.profile ?? {name: active.name};
        return json(200, {signedIn: true, clientID, binding: active.binding, ...profile,
          picture: picture ? '/api/account/avatar' : null, files: active.scopes.includes('files_write')});
      }
      if (req.method === 'GET' && url.pathname === '/api/account/avatar') {
        if (!active) throw new RequestError(401, 'Sign in to X-Center ID.');
        if (!active.profile?.picture) throw new RequestError(404, 'No profile picture.');
        const reply = await upstream(active.profile.picture, {
          headers: {Authorization: `Bearer ${active.accessToken}`}, redirect: 'error', signal: AbortSignal.timeout(6000)
        });
        const type = reply.headers.get('content-type')?.split(';')[0];
        if (!reply.ok || !reply.body || !['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
          await reply.body?.cancel();
          throw new RequestError(404, 'Profile picture unavailable.');
        }
        let size = 0;
        const chunks = [];
        for await (const chunk of reply.body) {
          size += chunk.length;
          if (size > pictureLimit) throw new RequestError(413, 'Profile picture too large.');
          chunks.push(chunk);
        }
        res.writeHead(200, {'Content-Type': type});
        return res.end(Buffer.concat(chunks));
      }

      const collection = /^\/api\/account\/sync\/(settings|records|native-records)$/.exec(url.pathname)?.[1];
      const upload = req.method === 'POST' && url.pathname === '/api/account/files';
      const container = /^\/api\/account\/(app-files|global-files)(\/uploads(?:\/[0-9a-f-]{36})?|\/[0-9a-f-]{36})?$/.exec(url.pathname);
      if (container) {
        if (!active) throw new RequestError(401, 'Sign in to X-Center ID.');
        if (req.headers['x-harmony-session'] && req.headers['x-harmony-session'] !== active.binding) {
          throw new RequestError(409, 'The signed-in account changed. Start again.');
        }
        const global = container[1] === 'global-files';
        const suffix = container[2] ?? '';
        const transfer = suffix.startsWith('/uploads');
        const allowed = transfer
          ? (suffix === '/uploads' ? ['POST'] : ['GET','PUT','POST','DELETE'])
          : (global ? [] : ['GET']);
        if (!allowed.includes(req.method)) throw new RequestError(405, 'Operation unavailable.');
        if (!active.scopes.includes(global ? 'files_write' : 'app_data')) throw new RequestError(403, 'X-Center ID permission is required.');
        const headers = {Authorization: `Bearer ${active.accessToken}`};
        let body;
        if (['POST','PUT'].includes(req.method)) {
          const input = await readJSON(req, req.method === 'PUT' ? 701_000 : 4096);
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RequestError(400, 'Invalid upload.');
          if (suffix === '/uploads') {
            const {name,size} = input;
            if (typeof name !== 'string' || !name.trim() || name.length > 200 || /[\\/\x00-\x1f]/.test(name) ||
                !Number.isSafeInteger(size) || size < 1 || size > 2_000_000_000) throw new RequestError(400, 'Invalid file.');
            body = JSON.stringify({name,size,...(global ? {} : {browseable:false})});
          } else {
            body = JSON.stringify(req.method === 'PUT' ? {position:input.position,content:input.content} : {});
          }
          headers['Content-Type'] = 'application/json';
        }
        const path = (global ? '/v1/files' : `/v1/apps/${encodeURIComponent(clientID)}/files`) + suffix;
        const query = new URLSearchParams();
        if (!suffix && url.searchParams.has('cursor')) query.set('cursor',url.searchParams.get('cursor'));
        if (!transfer && suffix && url.searchParams.get('metadata') === '1') query.set('metadata','1');
        const binary = !transfer && suffix && !query.has('metadata');
        const reply = await upstream(issuer + path + (query.size ? '?' + query : ''), {
          method:req.method, headers, body, redirect:'error', signal:AbortSignal.timeout(binary ? 300_000 : 30_000)
        });
        if (!reply.ok) {
          await reply.body?.cancel();
          throw new RequestError(reply.status >= 400 && reply.status < 500 ? reply.status : 502,'X-Center ID file operation failed.');
        }
        if (binary) {
          if (!reply.body) throw new RequestError(502,'File unavailable.');
          res.writeHead(200, {'Content-Type':'application/octet-stream','Content-Disposition':'attachment'});
          return await pipeline(Readable.fromWeb(reply.body),res);
        }
        return json(200,await reply.json());
      }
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
      if (res.headersSent) res.destroy();
      else json(error instanceof RequestError ? error.status : 502, {error: error instanceof RequestError ? error.message : 'Account service unavailable.'});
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
      return {sub, profile: normalizedProfile(profile),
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
