/* Shared by the page and service worker. The server's UUID receipts make retries safe. */
(() => {
  const opening = new Promise((resolve, reject) => {
    const request = indexedDB.open('srca-field-v1', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('settings'); request.result.createObjectStore('queue', { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function transact(store, mode, action) {
    const db = await opening;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = action(tx.objectStore(store));
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Device storage transaction was interrupted.'));
    });
  }
  const get = key => transact('settings', 'readonly', store => store.get(key));
  const set = (key, value) => transact('settings', 'readwrite', store => store.put(value, key));
  const all = () => transact('queue', 'readonly', store => store.getAll());
  const put = row => transact('queue', 'readwrite', store => store.put(row));
  const remove = id => transact('queue', 'readwrite', store => store.delete(id));
  async function bootstrap() {
    const response = await fetch('/api/field/bootstrap', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error(response.status === 401 ? 'Sign in online again before syncing. Saved entries have been kept.' : 'Staff access is unavailable. Saved entries have been kept.');
    const data = await response.json().catch(() => { throw new Error('The server didn’t answer properly. Saved entries have been kept.'); });
    // canSubmit is kept so the form still opens when the app is reopened offline (the server checks again on sync).
    await set('bootstrap', { user: data.user, initiatives: data.initiatives, canSubmit: data.canSubmit });
    return data;
  }
  // Resumable photo upload: ask the server how many bytes it already has, then send the rest in small chunks.
  // A dropped connection loses at most one chunk; the next sync continues from the server's count.
  const CHUNK = 256 * 1024;
  async function uploadPhoto(row, file, csrf) {
    const url = `/api/field/entries/${row.id}/photos/${file.id}/upload`;
    const check = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    const status = await check.json().catch(() => ({}));
    if (!check.ok) throw new Error(status.error || 'Photo upload could not start. It will try again.');
    if (status.uploaded) return;
    const total = file.blob.size;
    let offset = status.total === total ? status.received : 0;
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const response = await fetch(url, { method: 'PATCH', credentials: 'same-origin', body: file.blob.slice(offset, offset + CHUNK),
        headers: { 'Content-Type': 'application/offset+octet-stream', 'Upload-Offset': String(offset), 'Upload-Length': String(total), 'X-CSRF-Token': csrf } });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 && Number.isInteger(result.received)) { offset = result.received; continue; }
      if (!response.ok) throw new Error(result.error || 'Photo upload paused. It will continue from where it stopped.');
      if (result.uploaded) return;
      offset = result.received;
      row.uploadProgress = { ...(row.uploadProgress || {}), [file.id]: Math.round(offset / total * 100) };
      await put(row);
    }
    throw new Error('Photo upload did not finish. It will continue next time.');
  }
  async function doSync() {
    const data = await bootstrap();
    const rows = await all();
    let synced = 0, failed = 0;
    for (const row of rows) {
      if (row.userId !== data.user.id) continue;
      try {
        const response = await fetch('/api/field/entries', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': data.csrf }, body: JSON.stringify(row.body) });
        const receipt = await response.json().catch(() => ({ error: response.status === 429 ? 'Too many sync attempts right now. Your entry is saved and will try again in a few minutes.' : 'The server didn’t answer properly. Your entry is saved and will try again.' }));
        if (!response.ok) {
          // Staff kept the server's version: this device's version is saved on the server for the record,
          // so it no longer needs to be resent.
          if (response.status === 409 && receipt.resolution === 'kept_current') { await remove(row.id); synced++; continue; }
          if (response.status === 409 && receipt.conflictId) row.status = 'conflict';
          throw new Error(receipt.error || 'Entry could not sync.');
        }
        if (row.status === 'conflict') { delete row.status; await put(row); }
        for (const file of row.files) {
          if ((row.uploadedPhotos || []).includes(file.id)) continue;
          await uploadPhoto(row, file, data.csrf);
          row.uploadedPhotos = [...new Set([...(row.uploadedPhotos || []), file.id])];
          await put(row);
        }
        await remove(row.id);
        synced++;
      } catch (error) {
        row.lastError = error.message;
        await put(row);
        failed++;
      }
    }
    return { synced, failed };
  }
  let activeSync;
  async function sync() {
    if (activeSync) return activeSync;
    activeSync = (self.navigator?.locks ? self.navigator.locks.request('srca-field-sync', doSync) : doSync()).finally(() => { activeSync = null; });
    return activeSync;
  }
  self.SrcaQueue = { get, set, all, put, remove, bootstrap, sync };
})();
