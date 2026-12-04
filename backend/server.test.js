// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {createAccountServer, normalizedProfile} from './server.js';

test('binds account data and file writes to a consumed issuer session', async t => {
  const origin = 'https://harmony.xcenter.it';
  const calls = [];
  let renewals = 0;
  let remember = false;
  let nextSubject = 'first';
  const server = createAccountServer({
    origin, clientID: 'test-client',
    authorize: tx => {
      assert.ok(tx.scopes.split(' ').includes('offline_access'));
      return 'https://id.xcenter.it/auth?state=' + tx.state;
    },
    exchange: async (_, tx) => ({
      sub: nextSubject, profile: normalizedProfile({
        preferred_username: 'listener', given_name: 'Test', family_name: 'Listener',
        picture: 'https://id.xcenter.it/v1/profile/avatar', xcenter_verified: true
      }), scopes: tx.scopes.split(' '),
      expiresIn: remember ? 30 : 300, accessToken: 'provider-token',
      refreshToken: remember ? 'refresh-1' : undefined
    }),
    refresh: async () => {
      renewals++;
      await new Promise(resolve => setTimeout(resolve, 10));
      return {refreshToken:'refresh-2',accessToken:'renewed-token',expiresIn:300};
    },
    upstream: async (url, options) => {
      if (url.includes('/files/uploads')) {
        calls.push({url,...options});
        return Response.json({id:'c'.repeat(36),chunkSize:524288});
      }
      if (url.endsWith('/'+'c'.repeat(36))) return new Response('private audio');
      if (url.endsWith('/avatar')) {
        assert.equal(options.headers.Authorization, 'Bearer provider-token');
        assert.equal(options.redirect, 'error');
        return new Response(new Uint8Array([255,216,255,217]), {headers:{'Content-Type':'image/jpeg'}});
      }
      calls.push({url, ...options});
      return Response.json({revision:1,data:{theme:'dark'}});
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (path, options) => fetch(base + '/api/account' + path, {redirect:'manual', ...options});
  const post = (path, data, cookie, method = 'POST', extra = {}) => get(path, {
    method, headers: {Origin: origin, 'Content-Type':'application/json', ...(cookie ? {Cookie:cookie} : {}), ...extra},
    body:JSON.stringify(data)
  });
  async function start(files, session) {
    const result = await post('/start', {files}, session);
    assert.equal(result.status, 200);
    const state = new URL((await result.json()).location).searchParams.get('state');
    return {state, cookie: result.headers.getSetCookie()[0].split(';')[0]};
  }
  const callback = (tx, state = tx.state, session = '') => get('/callback?code=test&state=' + state, {
    headers: {Cookie: [tx.cookie, session].filter(Boolean).join('; ')}
  });
  const sessionFrom = result => result.headers.getSetCookie().find(value => value.startsWith('__Host-harmony-session')).split(';')[0];

  assert.equal((await get('/sync/settings')).status, 401);
  assert.equal((await get('/avatar')).status, 401);
  assert.equal((await get('/start', {method:'POST'})).status, 403);
  const tx = await start(false);
  assert.match((await callback(tx,'wrong')).headers.get('location'), /failed$/);
  const connected = await callback(tx);
  assert.match(connected.headers.get('location'), /connected$/);
  const session = sessionFrom(connected);
  const signedIn = {headers:{Cookie:session}};
  const {binding,...profile} = await (await get('',signedIn)).json();
  assert.match(binding,/^[\w-]{43}$/);
  assert.deepEqual(profile, {
    signedIn:true, clientID:'test-client', name:'Test Listener', givenName:'Test', familyName:'Listener',
    username:'listener', picture:'/api/account/avatar', files:false, verified:true, administrator:false
  });
  const avatar = await get('/avatar',signedIn);
  assert.equal(avatar.headers.get('cache-control'),'no-store');
  assert.equal(avatar.headers.get('content-type'),'image/jpeg');
  assert.equal((await avatar.arrayBuffer()).byteLength,4);
  assert.equal(normalizedProfile({picture:'https://example.com/avatar'}).picture,undefined);
  const fileHeaders = {'X-Harmony-Session':binding};
  assert.equal((await post('/app-files/uploads',{name:'backup',size:10},session)).status,409);
  assert.equal((await post('/global-files/uploads',{name:'backup',size:10},session,'POST',fileHeaders)).status,403);
  const privateUpload = await post('/app-files/uploads',{name:'backup',size:10,browseable:true},session,'POST',fileHeaders);
  assert.equal(privateUpload.status,200);
  assert.equal(calls.at(-1).url,'https://id.xcenter.it/v1/apps/test-client/files/uploads');
  assert.deepEqual(JSON.parse(calls.pop().body),{name:'backup',size:10,browseable:false});
  const download = await get('/app-files/'+'c'.repeat(36),{headers:{Cookie:session,...fileHeaders}});
  assert.equal(download.headers.get('content-type'),'application/octet-stream');
  assert.equal(await download.text(),'private audio');
  assert.match((await callback(tx)).headers.get('location'), /failed$/);
  assert.equal((await post('/files', {name:'track.wav',content:'YQ=='}, session)).status, 403);
  assert.equal((await post('/sync/settings', {theme:'dark'}, session, 'PUT')).status, 428);
  assert.equal((await post('/sync/settings', {theme:'dark'}, session, 'PUT', {'If-Match':'"0"'})).status, 200);
  assert.deepEqual(JSON.parse(calls[0].body), {data:{theme:'dark'},public:false});
  assert.equal(calls[0].headers.Authorization,'Bearer provider-token');

  const wrongAccount = await start(true,session);
  nextSubject = 'another';
  assert.match((await callback(wrongAccount,wrongAccount.state,session)).headers.get('location'), /failed$/);
  nextSubject = 'first';
  const files = await start(true,session);
  const allowed = sessionFrom(await callback(files,files.state,session));
  const allowedProfile = await (await get('',{headers:{Cookie:allowed}})).json();
  assert.equal((await post('/global-files/uploads',{name:'track.wav',size:10},allowed,'POST',fileHeaders)).status,409);
  assert.equal((await post('/global-files/uploads',{name:'track.wav',size:10},allowed,'POST',{'X-Harmony-Session':allowedProfile.binding})).status,200);
  assert.equal(calls.at(-1).url,'https://id.xcenter.it/v1/files/uploads');
  assert.equal((await get('/sync/settings',{headers:{Cookie:session}})).status, 401);
  assert.equal((await post('/files',{name:'../track.wav',content:'YQ=='},allowed)).status, 400);
  assert.equal((await post('/files',{name:'track.wav',content:'YQ=='},allowed)).status, 200);
  assert.equal(calls.at(-1).url,'https://id.xcenter.it/v1/files');
  assert.deepEqual(JSON.parse(calls.at(-1).body),{name:'track.wav',content:'YQ=='});
  await post('/logout',{},allowed);
  assert.equal((await get('/sync/settings',{headers:{Cookie:allowed}})).status, 401);
  assert.equal((await get('/avatar',{headers:{Cookie:allowed}})).status, 401);
  remember = true;
  const remembered = await callback(await start(false));
  const durable = sessionFrom(remembered);
  assert.match(remembered.headers.getSetCookie().at(-1), /Max-Age=1209600/);
  const responses = await Promise.all([get('',{headers:{Cookie:durable}}), get('',{headers:{Cookie:durable}})]);
  assert.equal(renewals, 1);
  assert.equal((await responses[0].json()).signedIn, true);
});

test('native pickup requires the original proof and can be consumed only once', async t => {
  const {createHash, randomBytes} = await import('node:crypto');
  const origin = 'https://harmony.xcenter.it';
  const server = createAccountServer({
    origin, clientID: 'test-client',
    authorize: tx => 'https://id.xcenter.it/auth?state=' + tx.state,
    exchange: async () => ({sub:'native-user', name:'Native user', scopes:['openid'], accessToken:'stub', expiresIn:300})
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (path, data) => fetch(base + path, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
  });
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const {id, location} = await (await post('/api/account/native/start',{challenge})).json();
  const proof = {id, verifier};
  const pickup = (value = proof) => post('/api/account/native/pickup', value);
  assert.equal((await pickup()).status, 202);
  assert.equal((await pickup({...proof,verifier:'a'.repeat(43)})).status, 404);
  const browser = await fetch(base + new URL(location).pathname + new URL(location).search, {redirect:'manual'});
  const state = new URL(browser.headers.get('location')).searchParams.get('state');
  const callback = await fetch(base + '/api/account/callback?code=example&state=' + state, {
    headers:{Cookie:browser.headers.getSetCookie()[0].split(';')[0]}
  });
  assert.match(await callback.text(), /Sign-in complete/);
  assert.equal(callback.headers.getSetCookie().some(cookie => cookie.startsWith('__Host-harmony-session')), false);
  const [first, second] = await Promise.all([pickup(), pickup()]);
  assert.deepEqual([first.status,second.status].sort(), [200,404]);
  const {session} = await (first.ok ? first : second).json();
  const response = await fetch(base + '/api/account',{headers:{Authorization:'Bearer ' + session}});
  assert.equal((await response.json()).name, 'Native user');
});
