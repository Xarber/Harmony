// SPDX-License-Identifier: AGPL-3.0-only
function sampleTone(frequency, title) {
  const rate = 8000;
  const frames = rate * 8;
  const buffer = new ArrayBuffer(44 + frames * 2);
  const view = new DataView(buffer);
  for (const [offset, label] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
    Array.from(label).forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  }
  view.setUint32(4, 36 + frames * 2, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, frames * 2, true);
  for (let frame = 0; frame < frames; frame++) {
    const envelope = Math.min(1, frame / 1200, (frames - frame) / 1600);
    view.setInt16(44 + frame * 2, Math.round(900 * envelope * Math.sin(frame * 2 * Math.PI * frequency / rate)), true);
  }
  return new File([buffer], title + '.wav', {type: 'audio/wav'});
}

export async function loadSampleLibrary(db) {
  if (db.name !== 'harmony-web-qa-v1') throw Error('Sample data requires the isolated test library.');
  const tracks = [];
  for (const [title, frequency] of [['Blue Hour', 220], ['First Light', 262], ['Quiet Streets', 330]]) {
    const {track} = await db.importAudio(sampleTone(frequency, title));
    const sample = {...track, artist: 'Harmony Samples', album: 'Evening Sketches', provenance: 'Synthetic demonstration'};
    if (title === 'Blue Hour') {
      sample.favorite = true;
      sample.lyrics = '[00:00.00]Blue settles over the street\n[00:03.00]Windows glow as we pass\n[00:06.00]Evening carries us home';
    }
    await db.put('tracks', sample);
    tracks.push(sample);
  }
  await db.put('playlists', {id: 'harmony-sample-evening', name: 'Evening Sketches', entries: tracks.map(track => ({
    id: 'harmony-sample-' + track.id, trackID: track.id, title: track.title, artist: track.artist
  }))});
}
