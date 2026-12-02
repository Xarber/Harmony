// SPDX-License-Identifier: AGPL-3.0-only
// Connect to an isolated Chrome instance started with --remote-debugging-port.
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

const [mode, origin = 'http://127.0.0.1:4175', output] = process.argv.slice(2);
assert(['qa', 'production'].includes(mode), 'Specify qa or production.');
const driver = process.env.HARMONY_CHROME_DEBUG_URL ?? 'http://127.0.0.1:9225';
const target = await fetch(driver + '/json/new?about:blank', {method: 'PUT'}).then(response => response.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, {once: true});
  socket.addEventListener('error', reject, {once: true});
});
const pending = new Map();
let number = 0;
socket.onmessage = ({data}) => {
  const {id, result, error} = JSON.parse(data);
  const call = pending.get(id);
  if (!call) return;
  pending.delete(id);
  clearTimeout(call.timer);
  if (error) call.reject(Error(error.message)); else call.resolve(result);
};
function send(method, params = {}) {
  const id = ++number;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(Error(method + ' timed out')); }, 12_000);
    pending.set(id, {resolve, reject, timer});
    socket.send(JSON.stringify({id, method, params}));
  });
}
async function evaluate(expression) {
  const response = await send('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true, userGesture: true
  });
  if (response.exceptionDetails) throw Error(response.result.description ?? expression);
  return response.result.value;
}
async function until(expression) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await evaluate(expression)) return;
    await delay(150);
  }
  throw Error('Condition did not pass: ' + expression);
}
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const navigate = path => send('Page.navigate', {url: origin + path});
async function viewport(width, height, mobile) {
  await send('Emulation.setDeviceMetricsOverride', {width, height, mobile, deviceScaleFactor: 1});
}
async function capture(device, scene) {
  await delay(300);
  const {data} = await send('Page.captureScreenshot', {format: 'png'});
  await writeFile(`${output}/${device}-${scene}.png`, Buffer.from(data, 'base64'));
}

try {
  if (mode === 'qa') {
    await navigate('/tests/browser.html');
    await until("document.readyState === 'complete' && typeof document.querySelector('#run')?.onclick === 'function'");
    await click('#run');
    await until("/ALL BROWSER CHECKS PASSED|FAIL /.test(document.querySelector('#results').textContent)");
    const report = await evaluate("document.querySelector('#results').textContent");
    console.log(report);
    assert.match(report, /ALL BROWSER CHECKS PASSED/);
    if (output) {
      await mkdir(output, {recursive: true});
      await send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-color-scheme', value: 'dark'}]});
      for (const [device, width, height] of [['desktop', 1080, 860], ['mobile', 390, 844]]) {
        await viewport(width, height, device === 'mobile');
        await navigate('/app/?qa=1');
        await until("location.pathname === '/app/' && document.querySelector('.collection-banner') !== null");
        await click('[data-view=settings]');
        await until("Array.from(document.querySelectorAll('button')).some(button => button.textContent === 'Load sample library')");
        await evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Load sample library').click()");
        await until("document.querySelector('#status').textContent === 'Sample library loaded.'");
        await send('Page.reload');
        await until("document.querySelectorAll('.track-row').length === 3");
        await capture(device, 'library');
        await click('[data-view=playlists]');
        await click('.playlist-tile');
        await until("document.querySelectorAll('.track-row').length === 3");
        await capture(device, 'playlists');
        await click('[data-view=library]');
        await click('button[aria-label="Play Blue Hour"]');
        await until("document.querySelector('#now-title').textContent === 'Blue Hour'");
        await click('#lyrics-toggle');
        await until("document.querySelectorAll('.lyric-line').length === 3");
        await capture(device, 'lyrics');
        await click('#toggle');
      }
    }
  } else {
    await viewport(390, 640, true);
    await navigate('/');
    await until("document.querySelector('#landing-view:not([hidden])') !== null && document.querySelector('#landing-view .icon') !== null");
    await click('#landing-view a[href="/app/"]');
    await until("document.querySelector('#introduction').open");
    await send('Page.reload');
    await until("document.querySelector('#introduction')?.open");
    await until("document.querySelector('[data-tour=screenshot]').naturalWidth > 0");
    await click('[data-tour=next]');
    await until("document.querySelector('[data-tour=step]').textContent === 'Step 2 of 3'");
    await click('[data-tour=back]');
    await until("document.querySelector('[data-tour=step]').textContent === 'Step 1 of 3'");
    await click('[data-tour=skip]');
    await navigate('/');
    await until("location.pathname === '/app/' && document.querySelector('#app-view:not([hidden])') !== null");
    await until("document.querySelector('#content .empty') !== null");
    assert.equal(await evaluate("document.querySelector('#introduction').open"), false);
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
    await click('[data-view=settings]');
    await until("document.querySelector('a[href^=\"/releases.html\"]') !== null");
    assert.equal(await evaluate("document.querySelector('.text-link') === null"), true);
    assert.equal(await evaluate("document.querySelector('input[type=url]') === null"), true);
    await evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Replay introduction').click()");
    await until("document.querySelector('#introduction').open");
    await click('[data-tour=next]');
    await click('[data-tour=next]');
    await click('[data-tour=next]');
    await until("!document.querySelector('#introduction').open");
    await click('a[href^="/releases.html"]');
    await until("document.getElementById('v0.1.0') !== null");
    await evaluate("localStorage.removeItem('harmony-introduction-seen')");
    await navigate('/app/');
    await until("document.querySelector('#content .empty') !== null");
    assert.equal(await evaluate("document.querySelector('#introduction').open"), false);
    await until('Boolean(navigator.serviceWorker.controller)');
    await send('Network.enable');
    await send('Network.emulateNetworkConditions', {offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0});
    await navigate('/app/');
    await until("document.querySelector('#app-view:not([hidden]) .empty') !== null");
    console.log('Production browser checks passed: landing, onboarding navigation and replay, responsive layout, release history, developer UI suppression and offline launch.');
  }
} finally {
  socket.close();
  await fetch(driver + '/json/close/' + target.id).catch(() => {});
}
