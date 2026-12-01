(() => {
  const q = self.SrcaQueue;
  const $ = selector => document.querySelector(selector);
  let bootstrap, location = null;
  const notice = message => { $('#notice').textContent = message; };
  function today() { const date = new Date(); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function connection() { $('#connection').textContent = navigator.onLine ? 'Connected · automatic sync enabled' : 'Offline · entries save on this device'; }
  function typeFields() {
    const people = $('#entry-type').value === 'people_served', business = $('#entry-type').value === 'business_metrics';
    $('#people-fields').hidden = !people; $('#business-fields').hidden = !business;
    $('#people-served').required = people;
    for (const selector of ['#employees', '#hours', '#revenue']) $(selector).required = business;
  }
  function addPerson() {
    const row = document.createElement('div'); row.className = 'consent-person';
    row.innerHTML = '<label>Person shown<input class="person-name" maxlength="120"></label><label>Who gave consent (leave blank if the adult shown gave their own consent)<input class="consented-by" maxlength="120"></label><label class="check"><input type="checkbox" class="child">The person shown is a child.</label><label class="check"><input type="checkbox" class="guardian">A parent or guardian gave consent for this photo.</label><button class="text-button remove-person" type="button">Remove this person</button>';
    row.querySelector('.remove-person').addEventListener('click', () => row.remove());
    $('#consent-people').append(row);
  }
  async function renderQueue() {
    const rows = (await q.all()).filter(row => row.userId === bootstrap?.user.id).sort((a, b) => a.savedAt - b.savedAt);
    $('#queue-count').textContent = String(rows.length); $('#queue-list').replaceChildren();
    if (!rows.length) { const p = document.createElement('p'); p.textContent = 'No entries waiting to sync for this account.'; $('#queue-list').append(p); }
    for (const row of rows) {
      const card = document.createElement('article'); card.className = 'queue-item';
      const heading = document.createElement('h3'); heading.textContent = row.projectName;
      const info = document.createElement('p'); info.textContent = `${row.body.date} · ${row.body.type.replaceAll('_', ' ')} · ${row.files.length} photo(s)`;
      const state = document.createElement('p'); state.textContent = row.status === 'conflict' ? 'Conflict: both versions are preserved. Ask staff to review Sync conflicts.' : row.lastError || 'Saved safely on this device. Waiting for sync.';
      card.append(heading, info, state); $('#queue-list').append(card);
    }
  }
  async function sync() {
    if (!navigator.onLine) return notice('You are offline. Saved entries will sync when a connection returns.');
    $('#sync').disabled = true;
    try { const result = await q.sync(); notice(result.synced ? `${result.synced} entry or entries synced. Staff can review them now.` : result.failed ? 'Some entries need attention. They remain saved below.' : 'Everything is synced for the signed-in account.'); }
    catch (error) { notice(error.message); }
    finally { $('#sync').disabled = false; await renderQueue(); }
  }
  async function compress(file) {
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) throw new Error('Choose JPEG, PNG, or WebP photos under 20 MB.');
    const bitmap = await createImageBitmap(file);
    const ratio = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * ratio)); canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.75));
    if (!blob || blob.size > 5 * 1024 * 1024) throw new Error('This photo could not be resized. Try a smaller JPEG or PNG.');
    return blob;
  }
  async function save(event) {
    event.preventDefault();
    const button = $('#save-entry'); button.disabled = true;
    try {
      if (!bootstrap?.user || bootstrap.user.role === 'viewer') throw new Error('An editor or admin account is needed to record entries.');
      const initiative = bootstrap.initiatives.find(i => i.id === $('#initiative').value);
      if (!initiative) throw new Error('Choose a project or business.');
      if (!location && !$('#location-reason').value.trim()) throw new Error('Capture GPS or explain why the location could not be captured.');
      const selected = [...$('#photos').files];
      if (selected.length > 5) throw new Error('Use up to five photos per entry.');
      if (selected.length && !$('#photo-alt').value.trim()) throw new Error('Describe the photos before saving.');
      const hasPeople = $('#photos-have-people').checked;
      const consents = hasPeople ? [...document.querySelectorAll('.consent-person')].map(row => {
        const personName = row.querySelector('.person-name').value.trim(), subjectIsChild = row.querySelector('.child').checked, guardianConsent = row.querySelector('.guardian').checked;
        const consentedBy = row.querySelector('.consented-by').value.trim();
        if (!personName || (subjectIsChild && (!guardianConsent || !consentedBy))) throw new Error('For each child, record the parent or guardian who agreed to public sharing.');
        return { id: crypto.randomUUID(), personName, consentedBy: consentedBy || personName, subjectIsChild, guardianConsent, consentedAt: new Date().toISOString() };
      }) : [];
      if (selected.length && hasPeople && !consents.length) throw new Error('Add a consent record for every person shown.');
      const files = [];
      for (const file of selected) files.push({ id: crypto.randomUUID(), blob: await compress(file) });
      const id = crypto.randomUUID();
      const body = { id, initiativeId: initiative.id, type: $('#entry-type').value, date: $('#entry-date').value,
        latitude: location?.latitude ?? null, longitude: location?.longitude ?? null, locationUnavailableReason: $('#location-reason').value,
        peopleServed: $('#people-served').value, employees: $('#employees').value, hours: $('#hours').value, monthlyRevenue: $('#revenue').value,
        note: $('#entry-note').value, consents, photos: files.map(file => ({ id: file.id, hasPeople, altText: $('#photo-alt').value.trim() })) };
      if (body.type === 'business_metrics' && initiative.kind !== 'business') throw new Error('Choose a business for a business metrics report.');
      await q.put({ id, userId: bootstrap.user.id, projectName: initiative.name, body, files, savedAt: Date.now(), uploadedPhotos: [] });
      event.target.reset(); $('#entry-date').value = today(); location = null; $('#gps-status').textContent = 'No GPS location recorded.'; $('#consent-people').replaceChildren(); $('#consent-section').hidden = true; typeFields();
      notice('Saved safely on this device.'); await renderQueue();
      if ('serviceWorker' in navigator) {
        try { const registration = await navigator.serviceWorker.getRegistration('/field/'); if (registration && 'sync' in registration) await registration.sync.register('srca-field-outbox'); }
        catch { /* Foreground/manual sync remains available if background registration is unsupported. */ }
      }
      if (navigator.onLine) await sync();
    } catch (error) { notice(error.name === 'QuotaExceededError' ? 'Device storage is full. Nothing was marked as saved. Free space or sync existing entries, then try again.' : error.message); }
    finally { button.disabled = false; }
  }
  async function start() {
    connection(); $('#entry-date').value = today(); typeFields();
    try {
      bootstrap = await q.get('bootstrap');
      try { bootstrap = await q.bootstrap(); } catch (error) { notice(bootstrap ? error.message : 'Sign in online once to load your project list, then return here.'); }
      if (bootstrap) {
        $('#identity').textContent = `${bootstrap.user.display_name} · ${bootstrap.user.role}`;
        for (const initiative of bootstrap.initiatives) { const option = document.createElement('option'); option.value = initiative.id; option.textContent = initiative.name; $('#initiative').append(option); }
        $('#entry-fields').disabled = bootstrap.user.role === 'viewer';
      }
      await renderQueue();
      if ('serviceWorker' in navigator) { await navigator.serviceWorker.register('/field/sw.js', { scope: '/field/' }); navigator.serviceWorker.addEventListener('message', () => renderQueue()); }
      if (navigator.onLine && bootstrap) await sync();
    } catch { notice('Device storage is unavailable. Use a regular browser window with storage enabled before recording entries.'); }
  }
  $('#entry-type').addEventListener('change', typeFields);
  $('#photos-have-people').addEventListener('change', event => { $('#consent-section').hidden = !event.target.checked; if (event.target.checked && !$('#consent-people').children.length) addPerson(); });
  $('#add-person').addEventListener('click', addPerson);
  $('#entry-form').addEventListener('submit', save); $('#sync').addEventListener('click', sync);
  $('#get-location').addEventListener('click', () => {
    if (!navigator.geolocation) return notice('GPS is unavailable. Add a location note instead.');
    navigator.geolocation.getCurrentPosition(position => { location = { latitude: position.coords.latitude, longitude: position.coords.longitude }; $('#gps-status').textContent = `GPS captured (accuracy approximately ${Math.round(position.coords.accuracy)} metres).`; }, () => { $('#gps-status').textContent = 'GPS was unavailable or permission was declined. Add a location note instead.'; }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
  });
  window.addEventListener('online', () => { connection(); sync(); }); window.addEventListener('offline', connection);
  window.addEventListener('focus', () => { if (navigator.onLine && bootstrap) sync(); });
  start();
})();
