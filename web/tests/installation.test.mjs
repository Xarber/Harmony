// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {configureInstallation} from '../app/installation.js';

test('offers installation only when the browser can prompt', async t => {
  const browser = new EventTarget();
  const display = new EventTarget();
  display.matches = false;
  browser.matchMedia = () => display;
  const button = new EventTarget();
  const fallback = {};
  let focused = 0;
  for (const [key, value] of Object.entries({
    window: browser, document: {querySelector: () => ({focus: () => focused++})}
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {configurable: true, value});
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  configureInstallation(button, fallback);
  assert.equal(button.hidden, true);
  assert.equal(fallback.hidden, false);
  const event = new Event('beforeinstallprompt', {cancelable: true});
  let prompted = 0;
  event.prompt = async () => { prompted++; };
  browser.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(button.hidden, false);
  assert.equal(prompted, 0);
  button.dispatchEvent(new Event('click'));
  await Promise.resolve();
  assert.equal(prompted, 1);
  assert.equal(button.hidden, true);
  assert.equal(focused, 1);
  browser.dispatchEvent(new Event('appinstalled'));
  assert.equal(fallback.hidden, true);
});
