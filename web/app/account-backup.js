// SPDX-License-Identifier: AGPL-3.0-only
import {accountRequest} from './account.js';
import {planAccountMerge} from './account-records.js';
import {validateIdeas} from './domain.js';

const prefix = 'harmony-web-backup-';
const digest = async blob => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), b => b.toString(16).padStart(2,'0')).join('');
const encode = blob => new Promise((resolve,reject)=>{
  const reader = new FileReader();
  reader.onerror = () => reject(Error('Could not read the file.'));
  reader.onload = () => resolve(String(reader.result).split(',')[1]);
  reader.readAsDataURL(blob);
});

export async function uploadFile(blob, name, global = false, binding) {
  const path = '/' + (global ? 'global-files' : 'app-files') + '/uploads';
  const {id,chunkSize} = await accountRequest(path,{method:'POST',data:{name,size:blob.size},binding});
  if (!/^[0-9a-f-]{36}$/.test(id) || !Number.isSafeInteger(chunkSize) || chunkSize<1 || chunkSize>524288) throw Error('Invalid upload response.');
  const transfer = path + '/' + id;
  try {
    for (let position=0; position<blob.size;) {
      const chunk = blob.slice(position,position+chunkSize);
      const next = await accountRequest(transfer,{method:'PUT',data:{position,content:await encode(chunk)},binding});
      position += chunk.size;
      if (next.received !== position) throw Error('Unexpected upload position.');
    }
    const result = await accountRequest(transfer,{method:'POST',data:{},binding});
    if (result.id !== id) throw Error('Unexpected upload receipt.');
    return id;
  } catch (error) {
    await accountRequest(transfer,{method:'DELETE',binding}).catch(()=>{});
    throw error;
  }
}

async function listFiles(binding) {
  const files = [];
  let cursor;
  do {
    const page = await accountRequest('/app-files'+(cursor?'?cursor='+encodeURIComponent(cursor):''),{binding});
    if (!Array.isArray(page.files)) throw Error('Invalid X-Center ID file list.');
    files.push(...page.files);
    if (page.nextCursor && (page.nextCursor===cursor || files.length>100000)) throw Error('Account file list is too large.');
    cursor = page.nextCursor;
  } while(cursor);
  return files;
}

async function downloadFile(descriptor,binding) {
  if (!/^[0-9a-f-]{36}$/.test(descriptor.id) || !/^[0-9a-f]{64}$/.test(descriptor.sha256) ||
      !Number.isSafeInteger(descriptor.size) || descriptor.size < 1 || descriptor.size > 256_000_000) throw Error('Invalid backup file descriptor.');
  const reply = await fetch('/api/account/app-files/'+descriptor.id,{cache:'no-store',credentials:'same-origin',headers:{'X-Harmony-Session':binding}});
  if (!reply.ok) throw Error('Could not download the private account file.');
  const blob = await reply.blob();
  if (blob.size!==descriptor.size || await digest(blob)!==descriptor.sha256) throw Error('Backup file integrity check failed.');
  return blob;
}

export async function saveBackup(db, theme, progress, binding) {
  if (db.name !== 'harmony-web-v1') throw Error('Sample data cannot be synchronized.');
  const [tracks,playlists,ideas,states,remote] = await Promise.all(['tracks','playlists','ideas','state'].map(store=>db.all(store)).concat(listFiles(binding)));
  const available = new Map(remote.filter(f=>f.name===('harmony-audio-'+f.sha256) || f.name===('harmony-media-'+f.sha256)).map(f=>[f.sha256,f]));
  let done = 0;
  const audio = [];
  for (const track of tracks) {
    progress(`Saving audio ${++done} of ${tracks.length}…`);
    const file = await db.get('files',track.id);
    if (!file?.blob) continue;
    const hash = await digest(file.blob);
    if (hash !== track.hash) throw Error('Local audio integrity check failed.');
    let item = available.get(hash);
    if (!item || item.size!==file.blob.size) {
      const id = await uploadFile(file.blob,'harmony-audio-'+hash,false,binding);
      item = {id,size:file.blob.size,sha256:hash};
      available.set(hash,item);
    }
    audio.push({hash,id:item.id,size:item.size});
  }
  const backup = {schemaVersion:1,project:'it.xarber.harmony.web',theme,tracks,playlists,ideas,states,audio};
  const manifest = new Blob([JSON.stringify(backup)],{type:'application/json'});
  await uploadFile(manifest,prefix+new Date().toISOString().replaceAll(':','-')+'.json',false,binding);
  return 'Full library backup saved to private X-Center ID storage.';
}

export async function restoreBackup(db, progress, binding) {
  if (db.name !== 'harmony-web-v1') throw Error('Sample data cannot be synchronized.');
  const files = await listFiles(binding);
  const latest = files.filter(f=>f.name.startsWith(prefix)&&f.name.endsWith('.json')).sort((a,b)=>b.name.localeCompare(a.name))[0];
  if (!latest) return 'No full web library backup exists yet.';
  const snapshot = JSON.parse(await (await downloadFile(latest,binding)).text());
  if (snapshot.project !== 'it.xarber.harmony.web' || !Array.isArray(snapshot.audio) || !Array.isArray(snapshot.ideas) || !Array.isArray(snapshot.states)) throw Error('Invalid backup.');
  const tracks = await db.all('tracks');
  const additions = planAccountMerge(snapshot,tracks,await db.all('playlists'));
  const ideas = validateIdeas({schemaVersion:1,project:'it.xarber.harmony',ideas:snapshot.ideas,exportedAt:0});
  if (!confirm('Restore the latest web library backup? Existing tracks, playlists and ideas are preserved.')) return '';
  const existingIdeas = new Set((await db.all('ideas')).map(idea=>idea.id));
  const freshIdeas = ideas.filter(idea=>!existingIdeas.has(idea.id)).map(value=>({store:'ideas',value,addOnly:true}));
  if (additions.length || freshIdeas.length) await db.write(additions.map(change=>({...change,addOnly:true})).concat(freshIdeas));
  const byHash = new Map((await db.all('tracks')).map(track=>[track.hash,track]));
  const descriptors = new Map(files.map(file=>[file.id,file]));
  let done=0;
  for (const item of snapshot.audio) {
    const track = byHash.get(item.hash);
    if (!track?.metadataOnly) continue;
    const file = descriptors.get(item.id);
    if (!file || file.sha256!==item.hash || file.size!==item.size) throw Error('A backup audio file is unavailable.');
    progress(`Restoring audio ${++done}…`);
    const blob = await downloadFile(file,binding);
    await db.importAudio(new File([blob],track.filename));
  }
  if (!await db.get('state','playback')) {
    const playback = snapshot.states.find(state=>state.id==='playback');
    if (playback && Array.isArray(playback.queue)) {
      const restored = await db.all('tracks');
      const playable = new Map(restored.filter(track=>!track.metadataOnly).map(track=>[track.hash,track.id]));
      const remoteIDs = new Map(snapshot.tracks.map(track=>[track.id,playable.get(track.hash)]));
      const queue = playback.queue.map(id=>remoteIDs.get(id)).filter(Boolean);
      if (queue.length) {
        const index = Number.isSafeInteger(playback.index) ? Math.max(0,Math.min(queue.length-1,playback.index)) : 0;
        await db.write([{store:'state',addOnly:true,value:{id:'playback',queue,index,
          position:Number.isFinite(playback.position)?Math.max(0,playback.position):0,
          shuffle:playback.shuffle===true,repeat:['off','all','one'].includes(playback.repeat)?playback.repeat:'off'}}]);
      }
    }
  }
  if (['system','light','dark'].includes(snapshot.theme)) {
    localStorage.setItem('harmony-theme',snapshot.theme);
    document.documentElement.dataset.theme=snapshot.theme;
  }
  return 'Restored the private backup. Existing library entries were preserved.';
}
