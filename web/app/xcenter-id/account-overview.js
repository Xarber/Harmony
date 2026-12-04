import { issuer, manageAppURL, safePhotoURL, signInURL } from './urls.js';



function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export class AccountOverview extends HTMLElement {
  #profile = null;
  #options = [];
  #busy = false;
  #error = '';
  #details = false;
  #opener;

  static observedAttributes = ['client-id', 'start-path', 'style-nonce'];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
  }

  connectedCallback() { this.#render(); }
  attributeChangedCallback() { this.#render(); }

  set profile(value) {
    if (!value) this.#details = false;
    this.#profile = value;
    this.#render();
  }
  get profile() { return this.#profile; }

  set syncOptions(value) {
    this.#options = value ?? [];
    this.#render();
  }

  #action(title, handler, className) {
    const button = node('button', title, className);
    button.type = 'button';
    button.disabled = this.#busy;
    button.addEventListener('click', handler);
    return button;
  }

  async #run(operation, message) {
    if (this.#busy) return;
    this.#busy = true;
    this.#error = '';
    for (const button of this.shadowRoot.querySelectorAll('button')) button.disabled = true;
    try { await operation(); }
    catch { this.#error = message; }
    finally {
      this.#busy = false;
      this.#render();
    }
  }

  #identity(profile) {
    const identity = node('div', '', 'identity');
    const fallback = node('span', (profile.name || profile.username || '?').slice(0, 1), 'avatar');
    fallback.setAttribute('aria-hidden', 'true');
    const url = safePhotoURL(profile.picture, location.origin);
    if (url) {
      const image = node('img');
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.addEventListener('error', () => image.replaceWith(fallback), { once: true });
      image.src = url;
      identity.append(image);
    } else identity.append(fallback);
    const copy = node('div', '', 'copy');
    copy.append(node('h2', profile.name || profile.username));
    if (profile.username) copy.append(node('p', '@' + profile.username));
    if (profile.email) copy.append(node('p', profile.email));
    const badges = node('div', '', 'badges');
    if (profile.verified) badges.append(node('small', 'Verified profile'));
    if (profile.administrator) badges.append(node('small', 'Administrator'));
    if (badges.childElementCount) copy.append(badges);
    identity.append(copy);
    return identity;
  }

  #link(title, url) {
    const link = node('a', title);
    link.href = url;
    return link;
  }

  #render() {
    if (!this.isConnected) return;
    const style = node('link');
    style.rel = 'stylesheet';
    style.href = new URL('./account-overview.css', import.meta.url).href;
    const card = node('section');
    const brand = node('div', 'X-Center ID', 'brand');
    const icon = node('img');
    icon.alt = '';
    icon.src = new URL('./xcenter-id-mark.png', import.meta.url).href;
    brand.prepend(icon);
    card.append(brand);
    const profile = this.#profile;
    if (!profile) {
      card.append(node('p', 'Sign in or create an account'));
      const path = this.getAttribute('start-path');
      if (this.signIn || path) card.append(this.#action('Continue with X-Center ID', () => this.#run(
        () => this.signIn ? this.signIn() : location.assign(signInURL(path, location.origin)), 'Could not sign in.'
      )));
    } else {
      card.append(this.#identity(profile), this.#action('Manage account & data →', () => {
        this.#details = true;
        dialog.showModal();
      }));
      this.#opener = card.lastElementChild;
    }
    const dialog = node('dialog');
    dialog.setAttribute('aria-label', 'Manage account and data');
    dialog.addEventListener('close', () => {
      if (!dialog.isConnected) return;
      this.#details = false;
      this.#opener?.focus();
    });
    if (profile) {
      const links = node('div', '', 'actions');
      links.append(this.#link('Open dashboard', issuer + '/dashboard'));
      const clientId = this.getAttribute('client-id');
      if (clientId) links.append(this.#link('Manage app', manageAppURL(clientId)));
      if (this.signOut) links.append(this.#action('Sign out', () => this.#run(() => this.signOut(), 'Could not sign out.'), 'danger'));
      dialog.append(this.#action('Back to settings', () => dialog.close()), this.#identity(profile), links);
      for (const option of this.#options) {
        const label = node('label');
        const description = node('span', option.label);
        if (option.description) description.append(node('p', option.description));
        const toggle = node('input');
        toggle.type = 'checkbox';
        toggle.checked = option.enabled;
        toggle.disabled = Boolean(option.disabled);
        toggle.addEventListener('change', () => {
          const enabled = toggle.checked;
          toggle.checked = option.enabled;
          toggle.disabled = true;
          void this.#run(() => option.onChange(enabled), 'Could not update this setting.');
        });
        label.append(description, toggle);
        dialog.append(label);
      }
      const settings = node('slot');
      settings.name = 'settings';
      dialog.append(settings);
    }
    const error = node('p', this.#error);
    error.setAttribute('role', 'alert');
    (this.#details ? dialog : card).append(error);
    this.shadowRoot.replaceChildren(style, card, dialog);
    if (profile && this.#details) dialog.showModal();
  }
}

if (!customElements.get('xcenter-account-overview')) {
  customElements.define('xcenter-account-overview', AccountOverview);
}
