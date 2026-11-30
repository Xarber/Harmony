// SPDX-License-Identifier: AGPL-3.0-only
export async function accountRequest(path = '', {method = 'GET', data, revision} = {}) {
  const headers = {Accept: 'application/json'};
  if (data !== undefined) headers['Content-Type'] = 'application/json';
  if (revision !== undefined) headers['If-Match'] = `"${revision}"`;
  const response = await fetch('/api/account' + path, {
    method, headers, credentials: 'same-origin', cache: 'no-store',
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  if (response.status === 404 && method === 'GET' && path.startsWith('/sync/')) return null;
  if (!response.ok) {
    if (response.status === 412 || response.status === 409) {
      throw new Error('The account copy changed on another device. View it before saving again.');
    }
    const reply = await response.json().catch(() => null);
    throw new Error(reply?.error ?? 'Account service unavailable.');
  }
  return response.json();
}

export async function startAccount(files = false) {
  const {location} = await accountRequest('/start', {method: 'POST', data: {files}});
  const destination = new URL(location);
  if (destination.origin !== 'https://id.xcenter.it') throw new Error('Unexpected account sign-in address.');
  window.location.assign(destination.href);
}

export async function saveAccountFile(blob, name) {
  if (blob.size > 10_000_000) throw new Error('Save files up to 10 MB to X-Center Files.');
  const content = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read the audio file.'));
    reader.readAsDataURL(blob);
  });
  await accountRequest('/files', {method: 'POST', data: {name, content}});
}
