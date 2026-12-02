// SPDX-License-Identifier: AGPL-3.0-only
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
const text = (value, limit = 1000) => typeof value === 'string' && value.length <= limit;

export function planAccountMerge(snapshot, tracks, playlists) {
  if (snapshot?.schemaVersion !== 1 || !Array.isArray(snapshot.tracks) || !Array.isArray(snapshot.playlists)) {
    throw new Error('Unsupported account library format.');
  }
  const knownIDs = new Set(tracks.map(track => track.id));
  const localByHash = new Map(tracks.map(track => [track.hash, track.id]));
  const knownPlaylists = new Set(playlists.map(playlist => playlist.id));
  const remoteTrackIDs = new Map();
  const changes = [];
  for (const track of snapshot.tracks) {
    if (!uuid.test(track?.id ?? '') || !digest.test(track.hash ?? '') || remoteTrackIDs.has(track.id) ||
        !text(track.title) || !track.title.trim() || !text(track.artist) || !text(track.album) ||
        !text(track.filename) || !text(track.lyrics, 60_000) || !Number.isFinite(track.duration) ||
        track.duration <= 0 || !text(track.addedAt, 64)) throw new Error('Invalid account track.');
    let localID = localByHash.get(track.hash);
    if (!localID) {
      localID = knownIDs.has(track.id) ? crypto.randomUUID() : track.id;
      changes.push({store: 'tracks', value: {
        id: localID, hash: track.hash, title: track.title, artist: track.artist, album: track.album,
        filename: track.filename, duration: track.duration, addedAt: track.addedAt, lyrics: track.lyrics,
        favorite: track.favorite === true, provenance: 'X-Center ID library snapshot', metadataOnly: true
      }});
      knownIDs.add(localID);
      localByHash.set(track.hash, localID);
    }
    remoteTrackIDs.set(track.id, localID);
  }
  const remotePlaylists = new Set();
  for (const playlist of snapshot.playlists) {
    if (!uuid.test(playlist?.id ?? '') || remotePlaylists.has(playlist.id) || !text(playlist.name) ||
        !playlist.name.trim() || !Array.isArray(playlist.entries)) throw new Error('Invalid account playlist.');
    remotePlaylists.add(playlist.id);
    const entries = playlist.entries.map(entry => {
      if (!uuid.test(entry?.id ?? '') || !text(entry.title) || !text(entry.artist ?? '')) {
        throw new Error('Invalid account playlist entry.');
      }
      return {id: entry.id, title: entry.title, artist: entry.artist ?? '', trackID: remoteTrackIDs.get(entry.trackID) ?? null};
    });
    if (!knownPlaylists.has(playlist.id)) changes.push({store: 'playlists', value: {id: playlist.id, name: playlist.name, entries}});
  }
  return changes;
}
