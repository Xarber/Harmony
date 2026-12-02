// SPDX-License-Identifier: AGPL-3.0-only
import {icon} from './icons.js';

const steps = [
  {title: 'Bring your music', detail: 'Import audio from your device. Harmony keeps a local copy and leaves your originals intact.', icon: 'library', screenshot: 'library'},
  {title: 'Make a playlist', detail: 'Group your songs or paste an ordered track list. Songs you still need stay visible in the list.', icon: 'list', screenshot: 'playlists'},
  {title: 'Listen your way', detail: 'Open Lyrics in the player to follow along. Add or edit lyrics from a song’s metadata editor.', icon: 'lyrics', screenshot: 'lyrics'}
];
const key = 'harmony-introduction-seen';

export function configureIntroduction(dialog, {qa, returningVisitor, available}) {
  let step = 0;
  let completed = returningVisitor;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null) completed = saved === 'yes';
  } catch { /* The tour still works in memory. */ }
  const select = name => dialog.querySelector('[data-tour="' + name + '"]');
  const screenshot = select('screenshot');
  screenshot.addEventListener('error', () => { screenshot.hidden = true; });
  function display() {
    const item = steps[step];
    select('title').textContent = item.title;
    select('description').textContent = item.detail;
    select('icon').replaceChildren(icon(item.icon));
    select('step').textContent = `Step ${step + 1} of ${steps.length}`;
    select('progress').value = step + 1;
    select('back').hidden = step === 0;
    select('next').textContent = step === steps.length - 1 ? 'Open Library' : 'Continue';
    const device = matchMedia('(max-width: 700px)').matches ? 'mobile' : 'desktop';
    screenshot.hidden = true;
    screenshot.src = `/assets/screenshots/${device}-${item.screenshot}.png`;
    if (screenshot.complete && screenshot.naturalWidth) screenshot.hidden = false;
  }
  screenshot.addEventListener('load', () => { screenshot.hidden = false; });
  function finish() {
    completed = true;
    if (!qa) {
      try { localStorage.setItem(key, 'yes'); } catch { /* Keep this session accessible. */ }
    }
    dialog.close();
  }
  function open() {
    if (dialog.open || !available()) return;
    step = 0;
    display();
    dialog.showModal();
    select('title').focus();
  }
  select('back').onclick = () => { step--; display(); select('title').focus(); };
  select('next').onclick = () => {
    if (step === steps.length - 1) return finish();
    step++;
    display();
    select('title').focus();
  };
  select('skip').onclick = finish;
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(); });
  return {
    open,
    offer() {
      if (qa || completed || dialog.open || !available()) return;
      try { localStorage.setItem(key, 'pending'); } catch { /* The tour can still open. */ }
      open();
    }
  };
}
