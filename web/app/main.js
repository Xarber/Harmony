// SPDX-License-Identifier: AGPL-3.0-only
import {LibraryDB} from './storage.js';
import {LocalPlayer} from './player.js';
import {VERSION,BUILD,clock,parseList,candidates,parseLRC,activeLyric,validateIdeas} from './domain.js';
import {icon,hydrateIcons} from './icons.js';
import {config} from './config.js';
import {planAccountMerge} from './account-records.js';
import {accountRequest,startAccount,saveAccountFile} from './account.js';
import {configureInstallation} from './installation.js';
import {configureNavigation, hasEntered} from './navigation.js';
import {configureIntroduction} from './introduction.js';
import './xcenter-id/account-overview.js';
const $=selector=>document.querySelector(selector);
configureInstallation($('#install-web-app'), $('#install-web-note'));
const qa=!config.production && new URLSearchParams(location.search).get('qa')==='1';
const db=new LibraryDB(qa?'harmony-web-qa-v1':'harmony-web-v1');
const player=new LocalPlayer(db);
let account = null;
const remoteRevisions = new Map();
const themeKey = 'harmony-theme';
let tracks=[],playlists=[],view='library',query='',currentPlaylist=null,preview=[],lyricTrack=null,lyricLines=[],lastLyric=-1,developerUntil=0,taps=0,importing=false,dirty=false;
let ready = false;
const returningFromAccount = new URLSearchParams(location.search).has('account');
const introduction = configureIntroduction($('#introduction'), {
 qa, returningVisitor: hasEntered(),
 available: () => ready && !$('#app-view').hidden && !document.querySelector('dialog[open]') && !importing && player.audio.paused
});
function node(tag,text='',className=''){const value=document.createElement(tag);value.textContent=text;if(className)value.className=className;return value;}
function button(label,name,action,className=''){const value=node('button','',className);value.type='button';value.setAttribute('aria-label',label);if(name)value.append(icon(name));else value.textContent=label;value.onclick=()=>safe(action);return value;}
function message(text,error=false){const status=document.querySelector('dialog[open] .dialog-status')??$('#status');status.textContent=text;status.classList.toggle('error',error);}
async function safe(action){try{await action();}catch(error){message(error.message??String(error),true);}}
async function reload(){[tracks,playlists]=await Promise.all([db.all('tracks'),db.all('playlists')]);render();}
function download(data,name,type='application/json'){const blob=data instanceof Blob?data:new Blob([data],{type});const url=URL.createObjectURL(blob);const link=node('a');link.href=url;link.download=name.replace(/[\\/\x00-\x1f]/g,'_');link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}
function card(title,text){const section=node('section','','card');section.append(node('h2',title));if(text)section.append(node('p',text));return section;}
function empty(title,description){const el=node('section','','empty');el.append(icon('wave'),node('h2',title),node('p',description));return el;}
function render(){
 const content=$('#content');content.replaceChildren();
 document.querySelectorAll('[data-view]').forEach(el=>el.setAttribute('aria-current',el.dataset.view===view?'page':'false'));
 $('#page-title').textContent=currentPlaylist?.name??({library:'Library',favorites:'Favorites',playlists:'Playlists',settings:'Settings'}[view]);
 $('#context').textContent=qa?'ISOLATED TEST LIBRARY':'YOUR MUSIC, YOUR SPACE';
 $('#import-button').hidden=view==='settings';
 if(view==='settings'){renderSettings(content);return;}
 if(view==='playlists'){renderPlaylists(content);return;}
 const banner=node('section','','collection-banner');const copy=node('div');copy.append(node('h2','Music, on your terms.'),node('p','A private home for the songs you own. Add a file, press play, and make yourself at home.'));banner.append(copy,icon('wave'));content.append(banner);
 const stats=node('div','','stats');for(const[label,value]of [['songs',tracks.length],['albums',new Set(tracks.map(t=>t.album).filter(Boolean)).size],['playlists',playlists.length]]){const stat=node('div','','stat');stat.append(node('strong',String(value)),node('span',label));stats.append(stat);}content.append(stats);
 const toolbar=node('div','','toolbar');const search=node('input');search.type='search';search.placeholder='Search songs, artists, albums';search.setAttribute('aria-label','Search library');search.value=query;search.oninput=()=>{query=search.value;renderTracks(list);};toolbar.append(search);content.append(toolbar);
 const list=node('div','','track-list');content.append(list);renderTracks(list);
}
function renderTracks(list){list.replaceChildren();const filtered=tracks.filter(t=>(view!=='favorites'||t.favorite)&&[t.title,t.artist,t.album,t.filename].some(value=>value.toLocaleLowerCase().includes(query.toLocaleLowerCase()))).sort((a,b)=>a.title.localeCompare(b.title));
 if(!filtered.length){list.append(empty(tracks.length?'No songs here yet':'Your collection starts here',tracks.length?'Try another search or mark a song as a favorite.':'Import audio from your device. Your originals stay safe, and your browser keeps a private copy for offline listening.'));return;}
 for(const track of filtered)list.append(trackRow(track,filtered.filter(t=>!t.metadataOnly).map(t=>t.id)));
}
function trackRow(track,ids){const row=node('div','','track-row');const play=button(`Play ${track.title}`,null,()=>player.start(ids,ids.indexOf(track.id)),'track-main');play.disabled = track.metadataOnly === true;play.replaceChildren();const art=node('div','','small-cover');art.append(icon('wave'));const info=node('span','','track-info');info.append(node('strong',track.title),node('span',`${(track.metadataOnly ? 'Import the original file to listen' : track.artist||'Unknown artist')}${track.album?' · '+track.album:''}`));play.append(art,info);row.append(play,node('span',clock(track.duration),'duration'));
 const actions=node('div','','track-actions');const favorite=button(track.favorite?'Remove favorite':'Favorite','heart',async()=>{track.favorite=!track.favorite;await db.put('tracks',track);await reload();});favorite.setAttribute('aria-pressed',String(track.favorite));actions.append(favorite,button('Edit metadata and lyrics','edit',()=>editTrack(track)),button('Export audio','download',async()=>{const file=await db.get('files',track.id);if(!file?.blob)throw Error('Audio is unavailable.');download(file.blob,track.filename); }));if (track.metadataOnly) actions.querySelector('[aria-label="Export audio"]').hidden = true;
 if (account?.files && !track.metadataOnly) actions.append(button('Save audio to X-Center Files','plus',async()=>{
   const file = await db.get('files', track.id);
   if (!file?.blob) throw Error('Audio is unavailable.');
   await saveAccountFile(file.blob, track.filename);
   message('Saved to the root of X-Center Files.');
 }));row.append(actions);return row;
}
function editTrack(track){const form=$('#edit-form');for(const field of ['id','title','artist','album','lyrics'])form.elements[field].value=track[field]??'';dirty=false;$('#editor').showModal();}
$('#edit-form').oninput=()=>{dirty=true;};
$('#edit-form').onsubmit=event=>{event.preventDefault();safe(async()=>{const form=event.target;const old=await db.get('tracks',form.elements.id.value);if(!old)throw Error('Track is no longer available.');const changed={...old,title:form.elements.title.value.trim(),artist:form.elements.artist.value.trim(),album:form.elements.album.value.trim(),lyrics:form.elements.lyrics.value};if(!changed.title)throw Error('Enter a title.');parseLRC(changed.lyrics);await db.put('tracks',changed);if(player.track?.id===changed.id){player.track=changed;lyricTrack=null;updatePlayer();}dirty=false;$('#editor').close();await reload();message('Metadata and lyrics saved in this browser.');});};
for(const close of document.querySelectorAll('[data-close]'))close.onclick=()=>{if(dirty&&!confirm('Discard unsaved changes?'))return;dirty=false;$('#'+close.dataset.close).close();};
for(const dialog of document.querySelectorAll('dialog'))dialog.addEventListener('cancel',event=>{if(dirty&&!confirm('Discard unsaved changes?'))event.preventDefault();else dirty=false;});
$('#import-button').onclick=()=>$('#audio-input').click();
$('#audio-input').onchange=event=>safe(async()=>{if(importing)return;importing=true;$('#import-button').disabled=true;let added=0,duplicates=0;const failures=[];try{for(const file of event.target.files){message(`Importing ${file.name}…`);try{const result=await db.importAudio(file);result.duplicate?duplicates++:added++;}catch(error){failures.push(`${file.name}: ${error.message}`);}}await reload();message(`${added} imported · ${duplicates} duplicates${failures.length?' · '+failures.join('; '):''}`,!!failures.length);}finally{importing=false;$('#import-button').disabled=false;event.target.value='';}});
function renderPlaylists(content){
 if(currentPlaylist){const current=playlists.find(p=>p.id===currentPlaylist.id);if(!current){currentPlaylist=null;render();return;}currentPlaylist=current;const tools=node('div','','toolbar');tools.append(button('All playlists',null,()=>{currentPlaylist=null;render();}),button('Play available songs','play',()=>player.start(current.entries.filter(e=>tracks.some(t=>t.id===e.trackID&&!t.metadataOnly)).map(e=>e.trackID))),button('Export playlist','download',()=>download(JSON.stringify(current,null,2),current.name+'.json')));content.append(tools);
 const add=node('select');add.setAttribute('aria-label','Add a song to this playlist');add.append(new Option('Add a song…',''));for(const track of tracks)add.append(new Option(track.title,track.id));add.onchange=()=>safe(async()=>{const track=tracks.find(t=>t.id===add.value);if(!track)return;current.entries.push({id:crypto.randomUUID(),title:track.title,artist:track.artist,trackID:track.id});await db.put('playlists',current);await reload();});content.append(add);
 if(!current.entries.length)content.append(empty('Give this playlist a first song','Choose a song above, or create a playlist by importing a track list.'));
 current.entries.forEach((entry,index)=>{const row=node('div','','track-row');const title=node('div','','track-info');title.append(node('strong',`${index+1}. ${entry.title}`),node('span',entry.trackID&&tracks.some(t=>t.id===entry.trackID&&!t.metadataOnly)?entry.artist||'Unknown artist':'Missing audio · metadata only'));row.append(title);for(const[step,label]of [[-1,'Move up'],[1,'Move down']]){const move=button(label,null,async()=>{const to=index+step;if(to<0||to>=current.entries.length)return;[current.entries[index],current.entries[to]]=[current.entries[to],current.entries[index]];await db.put('playlists',current);await reload();});move.textContent=step<0?'↑':'↓';move.disabled=index+step<0||index+step>=current.entries.length;row.append(move);}row.append(button('Remove playlist entry','trash',async()=>{current.entries.splice(index,1);await db.put('playlists',current);await reload();}));content.append(row);});return;}
 const tools=node('div','','toolbar');tools.append(button('Create or import a playlist','plus',()=>{$('#playlist-form').reset();$('#playlist-preview').replaceChildren();preview=[];dirty=false;$('#playlist-dialog').showModal();}));content.append(tools);
 if(!playlists.length)content.append(empty('A place for every mood','Create a playlist from local songs or paste an ordered track list. Missing recordings stay visible.'));
 for(const playlist of playlists){const tile=button(playlist.name,'list',()=>{currentPlaylist=playlist;render();},'playlist-tile');tile.append(node('span',`${playlist.name} · ${playlist.entries.length} tracks`));content.append(tile);}
}
function reviewPlaylist(){preview=parseList($('#playlist-form').elements.entries.value);const panel=$('#playlist-preview');panel.replaceChildren();preview.forEach(entry=>{const row=node('div','','preview-row');row.append(node('strong',entry.title),node('p',entry.artist||'Unknown artist'));const select=node('select');select.setAttribute('aria-label',`Match for ${entry.title}`);select.append(new Option('Unmatched · keep metadata only',''));for(const match of candidates(entry,tracks))select.append(new Option(`${match.track.title} · ${match.track.artist||'Unknown artist'} · ${Math.round(match.confidence*100)}% — confirm recording`,match.track.id));select.onchange=()=>{entry.trackID=select.value||null;};row.append(select);panel.append(row);});}
$('#preview-button').onclick=()=>safe(reviewPlaylist);
$('#playlist-form').oninput=event=>{dirty=true;if(event.target.name==='entries'){preview=[];$('#playlist-preview').replaceChildren();}};
$('#playlist-form').onsubmit=event=>{event.preventDefault();safe(async()=>{if(!preview.length&&event.target.elements.entries.value.trim()){reviewPlaylist();message('Review the suggested matches, then save again.');return;}const name=event.target.elements.name.value.trim();if(!name)throw Error('Enter a playlist name.');await db.put('playlists',{id:crypto.randomUUID(),name,entries:preview});dirty=false;$('#playlist-dialog').close();await reload();message('Playlist saved. Track order and missing entries were preserved.');});};
function renderAccount(content) {
 if (!account) { content.append(card('X-Center ID','Checking your account…')); return; }
 const overview = node('xcenter-account-overview');
 overview.signIn = () => startAccount();
 overview.signOut = async () => {
   account = await accountRequest('/logout', {method:'POST'});
   remoteRevisions.clear();
   overview.querySelector('[slot=settings]')?.remove();
   overview.profile = null;
 };
 if (account?.signedIn) {
   overview.setAttribute('client-id', account.clientID);
   overview.profile = account;
   const settings = node('details');
   settings.slot = 'settings';
   settings.append(node('summary','Syncing options'));
   const status = node('p');
   status.setAttribute('role','status');
   const run = action => async () => {
     if (settings.getAttribute('aria-busy') === 'true') return;
     settings.setAttribute('aria-busy','true');
     status.textContent = '';
     try { status.textContent = await action(); }
     catch (error) { status.textContent = error.message; }
     finally { settings.removeAttribute('aria-busy'); }
   };
   settings.append(node('p','Save private copies to X-Center ID or read the copies on this device. Library records include tracks, playlists and lyrics. Audio can be saved individually to X-Center Files.'));
   const syncActions = node('div','','toolbar');
   settings.append(syncActions, status);
   const backupBinding = account.binding;
   syncActions.append(button('Back up all library data',null,run(async()=>{
     if (!backupBinding) throw Error('Reload Harmony and sign in again.');
     if (!confirm('Save the entire local library, audio, playlists, ideas and settings to your private X-Center ID storage?')) return '';
     const {saveBackup} = await import('./account-backup.js');
     return saveBackup(db,localStorage.getItem(themeKey)||'system',text=>{status.textContent=text;},backupBinding);
   })),button('Restore full library backup',null,run(async()=>{
     if (!backupBinding) throw Error('Reload Harmony and sign in again.');
     if (!player.audio.paused || importing) throw Error('Pause playback and finish importing first.');
     const {restoreBackup} = await import('./account-backup.js');
     const result = await restoreBackup(db,text=>{status.textContent=text;},backupBinding);
     [tracks,playlists] = await Promise.all([db.all('tracks'),db.all('playlists')]);
     const appearance = document.querySelector('[aria-label="Appearance"]');
     if (appearance) appearance.value=localStorage.getItem(themeKey)||'system';
     return result;
   })));
   if (!account.files) {
     syncActions.append(button('Enable X-Center Files',null,run(() => startAccount(true))));
   }
   for (const [category, label] of [['settings','settings'],['records','library records']]) {
     const path = '/sync/' + category;
     syncActions.append(button(category === 'records' ? 'Merge account library records' : 'Read account settings',null,run(async()=>{
       const record = await accountRequest(path);
       remoteRevisions.set(category,record?.revision ?? 0);
       if (!record) return 'No account copy exists yet.';
       if (category === 'settings') {
         const theme = record.data?.theme;
         if (!['system','light','dark'].includes(theme)) throw Error('Account appearance settings are invalid.');
         localStorage.setItem(themeKey,theme);
         document.documentElement.dataset.theme = theme;
         const appearance = document.querySelector('[aria-label="Appearance"]');
         if (appearance) appearance.value = theme;
       } else {
         const [localTracks, localPlaylists] = await Promise.all([db.all('tracks'), db.all('playlists')]);
         const additions = planAccountMerge(record.data, localTracks, localPlaylists);
         if (!additions.length) return 'No new library records found.';
         if (!confirm(`Add ${additions.length} library records? Audio must be imported separately.`)) return '';
         await db.write(additions.map(change => ({...change, addOnly: true})));
         [tracks,playlists] = await Promise.all([db.all('tracks'),db.all('playlists')]);
       }
       return 'Read the private X-Center ID copy.';
     })));
     syncActions.append(button('Save ' + label + ' to account',null,run(async()=>{
       const revision = remoteRevisions.get(category);
       if (revision === undefined && await accountRequest(path)) throw Error('Read the account copy before replacing it.');
       const data = category === 'settings'
         ? {schemaVersion:1,theme:localStorage.getItem(themeKey) || 'system'}
         : {schemaVersion:1,tracks:await db.all('tracks'),playlists:await db.all('playlists')};
       await accountRequest(path,{method:'PUT',data,revision:revision ?? 0});
       remoteRevisions.delete(category);
       return 'Saved to your private X-Center ID storage.';
     })));
   }
   overview.append(settings);
 }
 content.append(overview);
}
function renderSettings(content){
 if (config.accountEnabled && !qa) renderAccount(content);
 const appearance=card('Make it yours','Choose an appearance that feels at home.');const select=node('select');select.setAttribute('aria-label','Appearance');for(const name of ['system','light','dark'])select.append(new Option(name[0].toUpperCase()+name.slice(1),name));select.value=localStorage.getItem('harmony-theme')||'system';select.onchange=()=>{document.documentElement.dataset.theme=select.value;localStorage.setItem('harmony-theme',select.value);};appearance.append(select);content.append(appearance);
 const privacy=card('Your library stays here','Your browser stores your library. Keep your original files and exports in case browser storage is cleared.');privacy.append(button('Request persistent storage','shield',async()=>message(await navigator.storage?.persist?.()?'Persistent storage granted. Keep original files as a backup.':'This browser did not grant persistent storage. Keep original files as a backup.')));content.append(privacy);
 const portability=card('Take your collection with you','Export metadata and playlists. Audio is exported separately from each song’s download button.');portability.append(button('Export library metadata','download',()=>download(JSON.stringify({schemaVersion:1,project:'it.xarber.harmony.web',tracks,playlists},null,2),'Harmony-web-library.json')));content.append(portability);
 const updates=card('Updates',`Harmony ${VERSION} · ${BUILD}. The app checks for a new web shell on launch and foreground return. Updates only reload after you choose, with playback paused and edits saved.`);updates.append(button('Check for web updates','repeat',async()=>{const registration=await navigator.serviceWorker?.getRegistration();if(!registration)throw Error('Service workers are unavailable. Use HTTPS or localhost.');await registration.update();message(registration.waiting?'A web update is ready.':'Web update check finished. No waiting version was found.');}));content.append(updates);
 const about=card('About Harmony','A local music library from OpenRecode.');if(config.production) about.append(node('p', `Version ${VERSION}`, 'hint')); else about.append(button(`Version ${VERSION} · tap three times for developer options`,null,()=>{if(++taps>=3){taps=0;developerUntil=Date.now()+30000;render();}},'text-link'));about.append(node('p','AGPL-3.0-only · Original audio, artwork and lyrics retain their own rights.','hint'),button('Replay introduction',null,()=>introduction.open()));content.append(about);
 if(!config.production && developerUntil>Date.now()){
   renderIdeas(content);
   if (!qa) renderSampleTools(content);
 }
 if (qa) {
   const samples = card('Sample library','These demonstration tracks are isolated from your music and account.');
   samples.append(button('Load sample library',null,async()=>{
     const {loadSampleLibrary} = await import('./sample-library.js');
     await loadSampleLibrary(db);
     await reload();
     message('Sample library loaded.');
   }));
   content.append(samples);
 }
 const links=node('div','','toolbar');
 const guide=node('a','Web guide & privacy');guide.href='/guide.html';
 const history=node('a','Release history');history.href='/releases.html#v'+VERSION;
 links.append(guide,history);content.append(links);
}
function swiftDate(){return Date.now()/1000-978307200;}
function renderIdeas(content){const section=card('Developer Ideas','Private notes in this browser, separate from your music. Existing IDs are preserved on import.');
 const form=node('form');const title=node('input');title.name='title';title.placeholder='Idea title';title.required=true;title.maxLength=500;title.setAttribute('aria-label','Idea title');const description=node('textarea');description.name='description';description.placeholder='Details';description.setAttribute('aria-label','Idea description');const submit=node('button','Save idea','primary');submit.type='submit';form.append(title,description,submit);form.onsubmit=event=>{event.preventDefault();safe(async()=>{const now=swiftDate();await db.put('ideas',{id:crypto.randomUUID(),title:title.value.trim(),description:description.value,category:'Improvement',priority:'Normal',status:'pending',createdAt:now,updatedAt:now});await reload();});};section.append(form);
 section.append(button('Export Ideas JSON','download',async()=>download(JSON.stringify({schemaVersion:1,project:'it.xarber.harmony',exportedAt:swiftDate(),ideas:await db.all('ideas')},null,2),'Harmony-ideas.json')));
 const input=node('input');input.type='file';input.accept='.json';input.hidden=true;input.onchange=()=>safe(async()=>{const file=input.files[0];if(!file)return;if(file.size>10_000_000)throw Error('Ideas export exceeds 10 MB.');const incoming=validateIdeas(JSON.parse(await file.text()));const existing=new Set((await db.all('ideas')).map(i=>i.id));const fresh=incoming.filter(i=>!existing.has(i.id));if(!confirm(`Add ${fresh.length} new ideas? Existing entries will stay unchanged.`))return;if(fresh.length)await db.write(fresh.map(value=>({store:'ideas',value})));await reload();message(`${fresh.length} ideas added. Existing IDs preserved.`);});section.append(input,button('Import Ideas JSON','plus',()=>input.click()));content.append(section);
 db.all('ideas').then(ideas=>{if(!section.isConnected)return;for(const idea of ideas){const row=node('div','','preview-row');row.append(node('strong',idea.title),node('p',idea.description));const status=node('select');status.setAttribute('aria-label',`Status for ${idea.title}`);for(const name of ['pending','approved','deferred','inProgress','implemented','rejected'])status.append(new Option(name,name));status.value=idea.status;status.onchange=()=>safe(async()=>{await db.put('ideas',{...idea,status:status.value,updatedAt:swiftDate()});});row.append(status);section.append(row);}}).catch(error=>message(error.message,true));
}
function renderSampleTools(content) {
 const section = card('Sample data','Open the real app screens with a separate browser library.');
 const preview = node('a','Open sample workspace','button');
 preview.href = '/app/?qa=1';
 preview.target = '_blank';
 preview.rel = 'noopener';
 section.append(preview);
 content.append(section);
}
for(const tab of document.querySelectorAll('[data-view]'))tab.onclick=()=>{view=tab.dataset.view;currentPlaylist=null;developerUntil=0;taps=0;render();};
$('#toggle').onclick=()=>safe(()=>player.toggle());$('#next').onclick=()=>safe(()=>player.next());$('#previous').onclick=()=>safe(()=>player.previous());$('#shuffle').onclick=()=>{player.shuffle=!player.shuffle;safe(()=>player.persist());updatePlayer();};$('#repeat').onclick=()=>{player.repeat=({off:'all',all:'one',one:'off'})[player.repeat];safe(()=>player.persist());updatePlayer();};$('#seek').oninput=event=>player.seek(Number(event.target.value));
$('#lyrics-toggle').onclick=()=>{$('#lyrics-panel').hidden=!$('#lyrics-panel').hidden;$('#lyrics-toggle').setAttribute('aria-expanded',String(!$('#lyrics-panel').hidden));};$('#lyrics-close').onclick=()=>{$('#lyrics-panel').hidden=true;$('#lyrics-toggle').setAttribute('aria-expanded','false');};
function updatePlayer(){const track=player.track;$('#now-title').textContent=track?.title??'A little room for music';$('#now-artist').textContent=track?.artist|| (track?'Unknown artist':'Import a song to start listening');$('#toggle').replaceChildren(icon(player.audio.paused?'play':'pause'));$('#toggle').setAttribute('aria-label',player.audio.paused?'Play':'Pause');$('#elapsed').textContent=clock(player.audio.currentTime);$('#duration').textContent=clock(track?.duration??0);$('#seek').max=String(track?.duration||1);if(document.activeElement!==$('#seek'))$('#seek').value=String(player.audio.currentTime);$('#shuffle').setAttribute('aria-pressed',String(player.shuffle));$('#repeat').setAttribute('aria-label','Repeat '+player.repeat);$('#repeat').setAttribute('aria-pressed',String(player.repeat!=='off'));
 if(lyricTrack!==track){lyricTrack=track;lastLyric=-1;const container=$('#lyric-lines');container.replaceChildren();lyricLines=parseLRC(track?.lyrics??'');if(!lyricLines.length)container.append(node('p','Add your own text or LRC in a song’s metadata editor.','hint'));lyricLines.forEach((line,index)=>{const item=button(line.text||'♪',null,()=>{if(line.time!==null)player.seek(line.time);},'lyric-line');item.dataset.index=index;if(line.time===null)item.disabled=true;container.append(item);});}
 const active=activeLyric(lyricLines,player.audio.currentTime);if(active!==lastLyric){lastLyric=active;document.querySelectorAll('.lyric-line').forEach(line=>line.classList.toggle('active',Number(line.dataset.index)===active));if($('#follow-lyrics').checked&&!$('#lyrics-panel').hidden)document.querySelector('.lyric-line.active')?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'});}
}
player.addEventListener('change',updatePlayer);player.addEventListener('failure',event=>message(event.detail,true));player.audio.addEventListener('error',()=>message('Playback could not continue. This browser may not support the encoding.',true));
let registration=null,lastCheck=0;
async function checkUpdates(){if(!registration||Date.now()-lastCheck<60*60*1000)return;lastCheck=Date.now();try { await registration.update(); } catch { /* Cached playback remains available. */ }}
async function serviceWorker(){if(!('serviceWorker'in navigator))return;registration=await navigator.serviceWorker.register('/sw.js');const waiting=()=>{$('#update-banner').hidden=!registration.waiting;};waiting();registration.addEventListener('updatefound',()=>registration.installing?.addEventListener('statechange',waiting));let applying=false;navigator.serviceWorker.addEventListener('controllerchange',()=>{if(applying)location.reload();});$('#update-button').onclick=()=>{if(dirty||importing||!player.audio.paused){message('Pause playback, finish imports and save or close your edits before updating.');return;}applying=true;registration.waiting?.postMessage({type:'APPLY_UPDATE'});};await checkUpdates();}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){if(developerUntil&&developerUntil<Date.now()){developerUntil=0;if(view==='settings')render();}safe(checkUpdates);}});
document.addEventListener('keydown',()=>document.documentElement.classList.add('keyboard'));document.addEventListener('pointerdown',()=>{document.documentElement.classList.remove('keyboard');if(developerUntil>Date.now())developerUntil=Date.now()+30000;});setInterval(()=>{if(developerUntil&&developerUntil<Date.now()){developerUntil=0;if(view==='settings')render();}},1000);
window.addEventListener('beforeunload',event=>{if(dirty||importing){event.preventDefault();event.returnValue='';}});
window.addEventListener('online',()=>message('Connected. Your library remains local.'));window.addEventListener('offline',()=>message('Offline · imported songs, playlists and lyrics remain available.'));
try { document.documentElement.dataset.theme = localStorage.getItem('harmony-theme') || 'system'; } catch { /* Use system appearance. */ }
hydrateIcons();
configureNavigation(() => { if (!returningFromAccount) introduction.offer(); });
if (config.accountEnabled && !qa) {
 accountRequest().then(result=>{
   account = result;
   render();
   const url = new URL(location.href);
   const resultCode = url.searchParams.get('account');
   if (resultCode === 'failed') message('X-Center ID sign-in did not complete.',true);
   if (resultCode === 'connected' || resultCode === 'failed') {
     url.searchParams.delete('account');
     history.replaceState(history.state,'',url);
   }
 }).catch(()=>{account = {signedIn:false}; if(view==='settings') render();});
}
safe(async()=>{
 try { await reload(); await player.restore(); updatePlayer(); }
 finally { ready = true; if (!returningFromAccount) introduction.offer(); }
 await serviceWorker();
 if(qa)message('Test library · separate browser storage. No production data is used.');
});
