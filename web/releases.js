// SPDX-License-Identifier: AGPL-3.0-only
import {icon} from './app/icons.js';

const icons = {
  'music.note.house': 'library', 'square.and.arrow.down': 'download',
  'quote.bubble': 'lyrics', 'lightbulb': 'info'
};
const make = (name, value) => {
  const element = document.createElement(name);
  element.textContent = value;
  return element;
};

async function showReleases() {
  const status = document.querySelector('#release-status');
  try {
    const response = await fetch('/releases.json');
    if (!response.ok) throw Error('Unavailable');
    const {schemaVersion, releases} = await response.json();
    if (schemaVersion !== 1 || !releases.length) throw Error('Unavailable');
    const history = document.querySelector('#release-history');
    for (const release of releases) {
      const article = make('article', '');
      article.className = 'card';
      article.id = 'v' + release.version;
      article.append(make('h2', 'Harmony ' + release.version), make('p', `${release.date} · ${release.channel}`));
      const list = make('ul', '');
      list.className = 'release-highlights';
      for (const highlight of release.highlights) {
        const row = make('li', '');
        row.append(icon(icons[highlight.icon]), make('span', highlight.title));
        list.append(row);
      }
      article.append(list);
      for (const [label, entries] of [['Fixes & Improvements', release.fixes], ['Compatibility', release.limitations]]) {
        if (!entries.length) continue;
        const details = make('details', '');
        details.append(make('summary', label));
        for (const entry of entries) details.append(make('p', entry));
        article.append(details);
      }
      history.append(article);
    }
    status.hidden = true;
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  } catch {
    status.textContent = 'Release history is temporarily unavailable.';
  }
}
showReleases();
