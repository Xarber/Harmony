// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {planAccountMerge} from '../app/account-records.js';

test('account merge adds metadata, remaps same recordings and preserves local records', () => {
  const localID = crypto.randomUUID();
  const first = {id: crypto.randomUUID(), hash: 'a'.repeat(64), title: 'First', artist: '', album: '', filename: 'a.wav', lyrics: '', duration: 1, addedAt: '2026-01-01'};
  const second = {...first, id: localID, hash: 'b'.repeat(64)};
  const playlist = {id: crypto.randomUUID(), name: 'Favorites', entries: [first, second, first].map(track => ({
    id: crypto.randomUUID(), title: track.title, trackID: track.id
  }))};
  const snapshot = {schemaVersion: 1, tracks: [first, second], playlists: [playlist]};
  const changes = planAccountMerge(snapshot, [{id: localID, hash: first.hash}], []);
  assert.equal(changes.length, 2);
  assert.notEqual(changes[0].value.id, localID);
  assert.equal(changes[0].value.metadataOnly, true);
  assert.deepEqual(changes[1].value.entries.map(entry => entry.trackID), [localID, changes[0].value.id, localID]);
  assert.throws(() => planAccountMerge({...snapshot, tracks: [first, first]}, [], []), /Invalid account track/);
  assert.deepEqual(planAccountMerge(snapshot, [{id: localID, hash: first.hash}, changes[0].value], [playlist]), []);
});
