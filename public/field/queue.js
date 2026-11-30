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
    const data = await response.json();
    await set('bootstrap', { user: data.user, initiatives: data.initiatives });
    return data;
  }
  async function doSync() {
    const data = await bootstrap();
    const rows = await all();
    let synced = 0, failed = 0;
    for (const row of rows) {
      if (row.userId !== data.user.id || row.status === 'conflict') continue;
      try {
        const response = await fetch('/api/field/entries', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': data.csrf }, body: JSON.stringify(row.body) });
        const receipt = await response.json();
        if (!response.ok) {
          if (response.status === 409 && receipt.conflictId) row.status = 'conflict';
          throw new Error(receipt.error || 'Entry could not sync.');
        }
        for (const file of row.files) {
          if ((row.uploadedPhotos || []).includes(file.id)) continue;
          const upload = await fetch(`/api/field/entries/${row.id}/photos/${file.id}`, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': file.blob.type, 'X-CSRF-Token': data.csrf }, body: file.blob });
          if (!upload.ok) { const result = await upload.json(); throw new Error(result.error || 'Photo upload interrupted.'); }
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
