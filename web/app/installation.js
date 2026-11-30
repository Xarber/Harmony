// SPDX-License-Identifier: AGPL-3.0-only
export function configureInstallation(button, fallback) {
  if (!button || !fallback) return;
  const standalone = window.matchMedia('(display-mode: standalone)');
  let installed = false;
  let prompt;
  function update() {
    const launchedAsApp = installed || standalone.matches || navigator.standalone === true;
    button.hidden = launchedAsApp || !prompt;
    fallback.hidden = launchedAsApp || Boolean(prompt);
  }
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    prompt = event;
    update();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    prompt = undefined;
    update();
  });
  standalone.addEventListener('change', update);
  button.addEventListener('click', async () => {
    if (!prompt) return;
    const offered = prompt;
    prompt = undefined;
    try {
      await offered.prompt();
    } catch {
      // The browser menu remains available if the native prompt could not open.
    } finally {
      update();
      if (button.hidden) document.querySelector('#install a[href="/app/"]')?.focus();
    }
  });
  update();
}
