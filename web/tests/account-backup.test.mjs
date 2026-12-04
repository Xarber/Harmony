import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash, randomUUID} from 'node:crypto';
import {saveBackup, restoreBackup, uploadFile} from '../app/account-backup.js';

test('private backup restores audio and repeated playlist entries and cancels failed transfers', async t => {
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const files = new Map(), pending = new Map();
  const originalFetch = globalThis.fetch;
  globalThis.FileReader = class {
    async readAsDataURL(blob) {
      this.result = 'data:;base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
      this.onload();
    }
  };
  globalThis.confirm = () => true;
  globalThis.localStorage = {setItem: (key,value) => assert.deepEqual([key,value],['harmony-theme','dark'])};
  globalThis.document = {documentElement:{dataset:{}}};
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const name of ['FileReader','confirm','localStorage','document']) delete globalThis[name];
  });
  let fail = false;
  globalThis.fetch = async (path,options) => {
    const headers = new Headers(options.headers);
    assert.equal(headers.get('X-Harmony-Session'),'fixture');
    const id = path.split('/').at(-1);
    const input = JSON.parse(options.body ?? 'null');
    const method = options.method ?? 'GET';
    if (path.endsWith('/app-files')) return Response.json({files:[...files.values()].map(({bytes,...file})=>file)});
    if (id==='uploads') {
      const transferID = randomUUID();
      pending.set(transferID,{...input,bytes:Buffer.alloc(0)});
      return Response.json({id:transferID,chunkSize:7});
    }
    if (method==='DELETE') {
      pending.delete(id);
      return Response.json({ok:true});
    }
    const transfer = pending.get(id);
    if (method==='PUT') {
      if (fail) return Response.json({error:'Interrupted'},{status:502});
      assert.equal(input.position,transfer.bytes.length);
      transfer.bytes = Buffer.concat([transfer.bytes,Buffer.from(input.content,'base64')]);
      return Response.json({received:transfer.bytes.length});
    }
    if (method==='POST') {
      assert.equal(transfer.bytes.length,transfer.size);
      files.set(id,{...transfer,id,sha256:sha(transfer.bytes)});
      pending.delete(id);
      return Response.json({id});
    }
    return new Response(files.get(id).bytes);
  };
  class Library {
    name = 'harmony-web-v1';
    stores = new Map(['tracks','playlists','ideas','state','files'].map(name=>[name,new Map()]));
    async all(store) { return [...this.stores.get(store).values()]; }
    async get(store,id) { return this.stores.get(store).get(id); }
    async write(changes) {
      for (const {store,value,addOnly} of changes) {
        if (addOnly) assert.equal(this.stores.get(store).has(value.id),false);
        this.stores.get(store).set(value.id,value);
      }
    }
    async importAudio(file) {
      const hash=sha(Buffer.from(await file.arrayBuffer()));
      const track=(await this.all('tracks')).find(track=>track.hash===hash);
      assert.equal(track.metadataOnly,true);
      this.stores.get('files').set(track.id,{id:track.id,blob:file});
      track.metadataOnly=false;
    }
  }
  const bytes = Buffer.from('original synthetic audio');
  const track = {id:randomUUID(),hash:sha(bytes),title:'Tone',artist:'',album:'',filename:'tone.wav',lyrics:'Original line',duration:2,addedAt:new Date(0).toISOString()};
  const playlist = {id:randomUUID(),name:'Repeat',entries:Array.from({length:2},()=>({id:randomUUID(),title:track.title,trackID:track.id}))};
  const source = new Library();
  await source.write([{store:'tracks',value:track},{store:'playlists',value:playlist},{store:'files',value:{id:track.id,blob:new Blob([bytes])}}]);
  await saveBackup(source,'dark',()=>{},'fixture');
  assert.equal(files.size,2);
  const target=new Library();
  await restoreBackup(target,()=>{},'fixture');
  await restoreBackup(target,()=>{},'fixture');
  assert.equal((await target.get('tracks',track.id)).lyrics,'Original line');
  assert.equal((await target.get('playlists',playlist.id)).entries.length,2);
  assert.deepEqual(Buffer.from(await (await target.get('files',track.id)).blob.arrayBuffer()),bytes);
  fail = true;
  await assert.rejects(uploadFile(new Blob([bytes]),'failed.wav',true,'fixture'),/Interrupted/);
  assert.equal(pending.size,0);
});
