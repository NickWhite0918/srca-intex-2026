(() => {
  const q = self.SrcaQueue;
  const $ = (selector) => document.querySelector(selector);
  let authenticated = false,
    bootstrap,
    location = null,
    personNumber = 0,
    attempted = false,
    syncState = 'Not synced yet';
  const notice = (message) => {
    $('#notice').textContent = message;
  };
  function today() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Pacific/Guadalcanal',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  function connection() {
    $('#connection').textContent = navigator.onLine
      ? 'Internet available · ' + syncState
      : 'Offline · saved entries stay on this device';
  }
  const labels = {
    education: 'Education support',
    household: 'Food or household support',
    construction: 'Water, sanitation or home-repair work',
    training: 'Training / employment support',
    check_in: 'Check-in / follow-up',
  };
  const supportOptions = {
    education: [
      ['school_fees', 'School fees'],
      ['supplies', 'Uniforms, books or supplies'],
      ['mentoring', 'Education mentoring'],
    ],
    household: [
      ['food', 'Food delivery'],
      ['essentials', 'Household essentials'],
      ['other', 'Other household support'],
    ],
  };
  function typeFields() {
    const business = $('#entry-type').value === 'business_metrics',
      kind = $('#activity-kind').value;
    for (const [id, show] of Object.entries({
      'activity-fields': !business,
      'activity-description': !business,
      'support-fields': !business && !!supportOptions[kind],
      'education-fields': !business && kind === 'education',
      'people-fields': !business && !!kind && kind !== 'check_in',
      'household-fields': !business && ['household', 'construction'].includes(kind),
      'construction-fields': !business && kind === 'construction',
      'training-fields': !business && kind === 'training',
      'business-fields': business,
    }))
      $('#' + id).hidden = !show;
    $('#activity-kind').required = !business;
    $('#activity-summary').required = !business;
    $('#support-kind').required = !business && !!supportOptions[kind];
    $('#work-status').required = !business && kind === 'construction';
    for (const id of ['employees', 'hours', 'revenue', 'report-month']) $('#' + id).required = business;
    const selectedSupport = $('#support-kind').value;
    $('#support-kind').replaceChildren(new Option('Choose support provided', ''));
    for (const [value, label] of supportOptions[kind] || [])
      $('#support-kind').append(new Option(label, value));
    if ((supportOptions[kind] || []).some(([v]) => v === selectedSupport))
      $('#support-kind').value = selectedSupport;
    $('#people-label').textContent =
      kind === 'education'
        ? 'Students supported this time (optional)'
        : kind === 'training'
          ? 'Participants supported this time (optional)'
          : 'People supported this time (optional)';
    $('#report-help').textContent = business
      ? 'Choose the month these figures cover. Staff review each dated snapshot; employee counts and revenue are not added across months.'
      : kind === 'check_in'
        ? 'Record observations and next steps. A check-in counts as one visit, without increasing the people-supported total.'
        : 'One activity, one entry. Include support counts here instead of recording the same visit twice.';
    const pillar = {
      education: 'education',
      household: 'basic-needs',
      construction: 'basic-needs',
      training: 'job-creation',
    }[kind];
    const selected = $('#initiative').value;
    $('#initiative').replaceChildren(new Option('Choose a project or business', ''));
    const eligible = (bootstrap?.initiatives || []).filter(
      (i) =>
        !i.is_demo &&
        !/^10000000-0000-4000-8000-00000000000[123]$/.test(i.id) &&
        (business ? i.kind === 'business' : !pillar || i.pillar_id === pillar),
    );
    for (const i of eligible) $('#initiative').append(new Option(i.name, i.id));
    if (eligible.length === 1) $('#initiative').value = eligible[0].id;
    else if (eligible.some((i) => i.id === selected)) $('#initiative').value = selected;
    $('#project-choice').hidden = eligible.length <= 1;
    $('#project-help').hidden = !bootstrap || eligible.length > 0 || (!business && !kind);
    $('#project-help').textContent =
      'No active SRCA project matches this activity. Ask an administrator to add or activate the real project before recording.';
  }
  function addPerson() {
    const row = document.createElement('div');
    row.className = 'consent-person';
    row.innerHTML =
      '<label>Person shown<input class="person-name" maxlength="120"></label><label>Who gave consent (leave blank if the adult shown gave their own consent)<input class="consented-by" maxlength="120"></label><label class="check"><input type="checkbox" class="child">The person shown is a child.</label><label class="check"><input type="checkbox" class="guardian">A parent or guardian gave consent for this photo.</label><button class="text-button remove-person" type="button">Remove this person</button>';
    for (const input of row.querySelectorAll('input')) input.id = `consent-${++personNumber}`;
    row.querySelector('.remove-person').addEventListener('click', () => {
      row.remove();
      renderReadiness();
    });
    $('#consent-people').append(row);
    renderReadiness();
  }
  function openSection(section, open = true) {
    if (!section) return;
    if (section.tagName === 'DETAILS') section.open = open;
    else {
      section.hidden = !open;
      document
        .querySelector('[aria-controls="' + section.id + '"]')
        .setAttribute('aria-expanded', String(open));
    }
  }
  for (const id of ['gps', 'photos'])
    $('#' + id + '-toggle').addEventListener('click', () => {
      const section = $('#' + id + '-section');
      openSection(section, section.hidden);
    });
  function clearErrors() {
    $('#entry-errors').hidden = true;
    $('#entry-error-list').replaceChildren();
    for (const element of document.querySelectorAll('[data-field-error]')) {
      const control = document.getElementById(element.dataset.fieldError);
      if (control) {
        control.removeAttribute('aria-invalid');
        const remaining = (control.getAttribute('aria-describedby') || '')
          .split(' ')
          .filter((id) => id && id !== element.id);
        if (remaining.length) control.setAttribute('aria-describedby', remaining.join(' '));
        else control.removeAttribute('aria-describedby');
      }
      element.remove();
    }
  }
  function showErrors(errors) {
    clearErrors();
    for (const { control, message } of errors) {
      const li = document.createElement('li');
      if (control) {
        const section = control.closest('[data-field-section]');
        openSection(section);
        control.setAttribute('aria-invalid', 'true');
        const inline = document.createElement('span');
        inline.className = 'field-error';
        inline.id = `${control.id}-error`;
        inline.dataset.fieldError = control.id;
        inline.textContent = message;
        control.insertAdjacentElement('afterend', inline);
        control.setAttribute(
          'aria-describedby',
          [control.getAttribute('aria-describedby'), inline.id].filter(Boolean).join(' '),
        );
        const link = document.createElement('a');
        link.href = `#${control.id}`;
        link.textContent = message;
        link.addEventListener('click', (event) => {
          event.preventDefault();
          openSection(section);
          control.focus();
        });
        li.append(link);
      } else li.textContent = message;
      $('#entry-error-list').append(li);
    }
    $('#entry-errors').hidden = false;
    $('#entry-errors').focus();
    const feedback = $('#save-feedback');
    feedback.dataset.state = 'error';
    feedback.textContent = `Entry was not saved. ${errors.map((error) => error.message).join(' ')}`;
    notice('Entry was not saved. Check the highlighted fields and the message beside Save.');
  }
  function entryErrors() {
    const errors = [],
      add = (selector, message) => errors.push({ control: $(selector), message });
    for (const control of $('#entry-form').querySelectorAll('input,select,textarea')) {
      if (control.disabled || control.closest('[hidden]:not([data-field-section])')) continue;
      if (!control.validity.valid)
        errors.push({
          control,
          message: `${control.closest('label')?.childNodes[0]?.textContent.trim() || 'Field'}: ${control.validationMessage}`,
        });
    }
    const initiative = bootstrap?.initiatives.find((i) => i.id === $('#initiative').value);
    if (
      !initiative &&
      ($('#entry-type').value === 'business_metrics' || $('#activity-kind').value) &&
      !errors.some((e) => e.control === $('#initiative'))
    ) {
      if ($('#project-choice').hidden)
        errors.push({
          message:
            'No matching project is available for this activity. Ask an administrator to add or activate one.',
        });
      else add('#initiative', 'Choose a project or business.');
    }
    if ($('#entry-type').value === 'business_metrics' && initiative && initiative.kind !== 'business')
      add('#initiative', 'Choose a business for a business metrics report.');
    if (
      $('#entry-type').value === 'business_metrics' &&
      $('#report-month').value > $('#entry-date').value.slice(0, 7)
    )
      add('#report-month', 'Choose a reporting month on or before the report date.');
    if (!location && !$('#location-reason').value.trim())
      add('#location-reason', 'Capture GPS or explain where the work happened.');
    const files = [...$('#photos').files];
    if (files.length > 5) add('#photos', 'Choose no more than five photos.');
    if (
      files.some(
        (f) =>
          !['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(f.type) ||
          f.size > 20 * 1024 * 1024,
      )
    )
      add(
        '#photos',
        'Choose JPEG, PNG or WebP photos under 20 MB. For an iPhone HEIC photo, use a JPEG version or PNG screenshot.',
      );
    if (files.length && !$('#photo-alt').value.trim()) add('#photo-alt', 'Add a description of the photos.');
    if (files.length && $('#photos-have-people').checked) {
      const people = [...document.querySelectorAll('.consent-person')];
      if (!people.length) add('#add-person', 'Add a consent record for every person shown.');
      if (people.length > 20) add('#add-person', 'Use no more than twenty consent records per entry.');
      for (const person of people) {
        const name = person.querySelector('.person-name'),
          child = person.querySelector('.child'),
          guardian = person.querySelector('.guardian'),
          consent = person.querySelector('.consented-by');
        if (!name.value.trim())
          errors.push({ control: name, message: 'Enter the name of each person shown.' });
        if (child.checked && !guardian.checked)
          errors.push({
            control: guardian,
            message: 'A parent or guardian must consent before a child’s photo can be shared.',
          });
        if (guardian.checked && !consent.value.trim())
          errors.push({ control: consent, message: 'Enter the parent or guardian who gave consent.' });
      }
    }
    return errors;
  }
  function renderReadiness() {
    $('#location-summary').textContent = location
      ? 'GPS captured'
      : $('#location-reason').value.trim()
        ? 'Location noted'
        : 'Add location';
    $('#note-summary').textContent = $('#entry-note').value.trim() ? 'Note added' : 'Optional';
    const photoCount = $('#photos').files.length;
    $('#photos-summary').textContent = photoCount
      ? `${photoCount} ${photoCount === 1 ? 'photo' : 'photos'}`
      : 'Optional';
    const panel = $('#entry-readiness');
    if (!panel || !bootstrap || bootstrap.canSubmit === false) return;
    const errors = entryErrors();
    panel.replaceChildren();
    if (!attempted) {
      panel.textContent =
        'Add the activity, date, what happened and a location. Counts, photos and private notes are optional.';
      return;
    }
    const heading = document.createElement('strong');
    heading.textContent = errors.length ? 'Still needed before saving:' : 'Ready to save on this device.';
    panel.append(heading);
    if (errors.length) {
      const list = document.createElement('ul');
      for (const error of errors) {
        const li = document.createElement('li');
        li.textContent = error.message;
        list.append(li);
      }
      panel.append(list);
    }
  }
  function savedDetails(row) {
    const details = document.createElement('details'),
      summary = document.createElement('summary');
    summary.textContent = 'View saved entry and photos';
    details.append(summary);
    const dl = document.createElement('dl');
    dl.className = 'saved-entry-details';
    const body = row.body;
    const fields = [
      ['Project / business', row.projectName],
      ['Entry type', body.type.replaceAll('_', ' ')],
      ['Date', body.date],
      ['Activity', labels[body.activityKind]],
      ['What happened', body.activitySummary],
      ['Support provided', body.supportKind?.replaceAll('_', ' ')],
      ['School term', body.schoolTerm],
      ['Work progress', body.workStatus?.replaceAll('_', ' ')],
      ['Units newly completed', body.unitsCompleted],
      ['Households supported', body.householdsSupported],
      ['Confirmed job starts', body.jobsStarted],
      ['Reporting month', body.reportingMonth],
      ['Next steps', body.nextSteps],
      ['People served', body.peopleServed],
      ['Employees', body.employees],
      ['Hours worked', body.hours],
      ['Monthly revenue (SBD)', body.monthlyRevenue],
      ['Latitude', body.latitude],
      ['Longitude', body.longitude],
      ['Location note', body.locationUnavailableReason],
      ['Staff note', body.note],
      ['Entry reference', row.id],
    ];
    for (const [label, value] of fields) {
      if (value === null || value === undefined || value === '') continue;
      if (
        (label === 'People served' && !['people_served', 'activity'].includes(body.type)) ||
        (['Employees', 'Hours worked', 'Monthly revenue (SBD)'].includes(label) &&
          body.type !== 'business_metrics')
      )
        continue;
      const dt = document.createElement('dt'),
        dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = String(value);
      dl.append(dt, dd);
    }
    details.append(dl);
    for (const consent of body.consents || []) {
      const p = document.createElement('p');
      p.textContent = `Consent: ${consent.personName}; given by ${consent.consentedBy}${consent.guardianConsent ? ' (parent / guardian)' : ''}; ${consent.consentedAt}`;
      details.append(p);
    }
    let imagesLoaded = false;
    details.addEventListener('toggle', () => {
      if (!details.open || imagesLoaded) return;
      imagesLoaded = true;
      for (const file of row.files) {
        const photo = (body.photos || []).find((p) => p.id === file.id);
        const figure = document.createElement('figure'),
          img = document.createElement('img'),
          caption = document.createElement('figcaption');
        img.alt = photo?.altText || 'Saved field photo';
        const reader = new FileReader();
        reader.onload = () => {
          if (img.isConnected) img.src = reader.result;
        };
        reader.onerror = () => {
          caption.textContent = 'Photo preview unavailable. The saved photo remains queued for upload.';
        };
        caption.textContent =
          (photo?.altText || 'Saved field photo') +
          ((row.uploadedPhotos || []).includes(file.id)
            ? ' · Uploaded'
            : row.uploadProgress?.[file.id]
              ? ` · ${row.uploadProgress[file.id]}% uploaded, will continue`
              : ' · Waiting to upload');
        figure.append(img, caption);
        details.append(figure);
        reader.readAsDataURL(file.blob);
      }
    });
    return details;
  }
  async function renderQueue() {
    const rows = (await q.all())
      .filter((row) => row.userId === bootstrap?.user.id)
      .sort((a, b) => a.savedAt - b.savedAt);
    const expanded = new Set(
      [...$('#queue-list').querySelectorAll('article')]
        .filter((card) => card.querySelector('details[open]'))
        .map((card) => card.dataset.entryId),
    );
    $('#queue-count').textContent = String(rows.length);
    $('#queue-list').replaceChildren();
    if (!rows.length) {
      const p = document.createElement('p');
      p.textContent = 'No entries waiting to sync for this account.';
      $('#queue-list').append(p);
    }
    for (const row of rows) {
      const card = document.createElement('article');
      card.className = 'queue-item';
      card.dataset.entryId = row.id;
      const heading = document.createElement('h3');
      heading.textContent = row.projectName;
      const info = document.createElement('p');
      info.textContent = `${row.body.date} · ${row.body.type.replaceAll('_', ' ')} · ${row.files.length} photo(s)`;
      const state = document.createElement('p');
      state.textContent =
        row.status === 'conflict'
          ? 'Conflict: both versions are preserved. Ask staff to review Sync conflicts.'
          : row.lastError || 'Saved safely on this device. Waiting for sync.';
      const details = savedDetails(row);
      card.append(heading, info, state, details);
      $('#queue-list').append(card);
      details.open = expanded.has(row.id);
    }
  }
  // Sync progress bar under the Sync button: which entry, which photo, and how far along overall.
  const bar = document.createElement('div');
  bar.className = 'sync-progress';
  bar.hidden = true;
  bar.innerHTML = '<progress max="100" value="0" aria-label="Sync progress"></progress><span></span>';
  $('#sync').after(bar);
  function showProgress(state) {
    if (!state) {
      bar.hidden = true;
      return;
    }
    const text =
      `Syncing entry ${state.entry} of ${state.total}` +
      (state.photo ? ` · photo ${state.photo.number} of ${state.photo.count} (${state.photo.percent}%)` : '');
    bar.hidden = false;
    bar.querySelector('progress').value = state.percent;
    bar.querySelector('progress').setAttribute('aria-valuetext', text);
    bar.querySelector('span').textContent = text;
  }
  q.onProgress(showProgress);
  async function sync() {
    if (!navigator.onLine)
      return notice('You are offline. Saved entries will sync when a connection returns.');
    $('#sync').disabled = true;
    try {
      syncState = 'Syncing…';
      connection();
      const result = await q.sync();
      const remaining = (await q.all()).filter((row) => row.userId === bootstrap?.user.id),
        pending = remaining.length;
      syncState =
        result.failed || pending
          ? 'Sync incomplete · entries remain on this device'
          : 'Server confirmed sync';
      connection();
      notice(
        result.failed || pending
          ? `${result.synced} synced; ${pending} still saved on this device. Open the saved entries below for details.`
          : result.synced
            ? `${result.synced} entry or entries synced, including all photos. Staff can review them now.`
            : 'Everything is synced for the signed-in account.',
      );
      const feedback = $('#save-feedback');
      if (feedback.dataset.entryId && !remaining.some((row) => row.id === feedback.dataset.entryId)) {
        feedback.dataset.state = 'success';
        feedback.textContent =
          'Success: your saved entry and all its photos have synced. Staff can review them now.';
      }
    } catch (error) {
      syncState = 'Sync needs attention';
      connection();
      notice(error.message);
    } finally {
      $('#sync').disabled = false;
      showProgress(null);
      await renderQueue();
    }
  }
  async function compress(file) {
    if (
      !['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'].includes(file.type) ||
      file.size > 20 * 1024 * 1024
    )
      throw new Error('Choose JPEG, PNG, or WebP photos under 20 MB.');
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      openSection($('#photos-section'));
      throw new Error(
        'This browser cannot read this photo. On iPhone, choose a JPEG from Camera → Formats → Most Compatible, or a PNG screenshot. Your form is still here; remove this photo to save without it.',
      );
    }
    const ratio = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.75));
    if (!blob || blob.size > 5 * 1024 * 1024)
      throw new Error('This photo could not be resized. Try a smaller JPEG or PNG.');
    return blob;
  }
  async function save(event) {
    event.preventDefault();
    attempted = true;
    $('#save-feedback').textContent = '';
    delete $('#save-feedback').dataset.entryId;
    clearErrors();
    const errors = entryErrors();
    if (errors.length) {
      showErrors(errors);
      return;
    }
    const button = $('#save-entry');
    button.disabled = true;
    let locallySaved = false;
    try {
      if (!bootstrap?.user || bootstrap.canSubmit === false)
        throw new Error('Your role needs field submission permission to record entries.');
      const initiative = bootstrap.initiatives.find((i) => i.id === $('#initiative').value);
      if (!initiative) throw new Error('Choose a project or business.');
      if (!location && !$('#location-reason').value.trim())
        throw new Error('Capture GPS or explain why the location could not be captured.');
      const selected = [...$('#photos').files];
      if (selected.length > 5) throw new Error('Use up to five photos per entry.');
      if (selected.length && !$('#photo-alt').value.trim())
        throw new Error('Describe the photos before saving.');
      const hasPeople = selected.length > 0 && $('#photos-have-people').checked;
      const consents = hasPeople
        ? [...document.querySelectorAll('.consent-person')].map((row) => {
            const personName = row.querySelector('.person-name').value.trim(),
              subjectIsChild = row.querySelector('.child').checked,
              guardianConsent = row.querySelector('.guardian').checked;
            const consentedBy = row.querySelector('.consented-by').value.trim();
            if (!personName || (subjectIsChild && (!guardianConsent || !consentedBy)))
              throw new Error('Record each person and the guardian who gave consent for a child.');
            return {
              id: crypto.randomUUID(),
              personName,
              consentedBy: consentedBy || personName,
              subjectIsChild,
              guardianConsent,
              consentedAt: new Date().toISOString(),
            };
          })
        : [];
      if (selected.length && hasPeople && !consents.length)
        throw new Error('Add a consent record for every person shown.');
      const files = [];
      for (const file of selected) files.push({ id: crypto.randomUUID(), blob: await compress(file) });
      const id = crypto.randomUUID();
      const body = {
        id,
        initiativeId: initiative.id,
        type: $('#entry-type').value,
        date: $('#entry-date').value,
        latitude: location?.latitude ?? null,
        longitude: location?.longitude ?? null,
        locationUnavailableReason: $('#location-reason').value,
        peopleServed: $('#people-served').value,
        employees: $('#employees').value,
        hours: $('#hours').value,
        monthlyRevenue: $('#revenue').value,
        formVersion: 2,
        activityKind: $('#activity-kind').value,
        activitySummary: $('#activity-summary').value,
        supportKind: $('#support-kind').value,
        schoolTerm: $('#school-term').value,
        workStatus: $('#work-status').value,
        unitsCompleted: $('#units').value,
        householdsSupported: $('#households').value,
        jobsStarted: $('#jobs').value,
        reportingMonth: $('#report-month').value,
        nextSteps: '',
        note: $('#entry-note').value,
        consents,
        photos: files.map((file) => ({ id: file.id, hasPeople, altText: $('#photo-alt').value.trim() })),
      };
      if (body.type === 'business_metrics' && initiative.kind !== 'business')
        throw new Error('Choose a business for a business metrics report.');
      await q.put({
        id,
        userId: bootstrap.user.id,
        projectName: initiative.name,
        body,
        files,
        savedAt: Date.now(),
        uploadedPhotos: [],
      });
      locallySaved = true;
      attempted = false;
      event.target.reset();
      $('#entry-date').value = today();
      location = null;
      $('#gps-status').textContent = 'No GPS location recorded.';
      $('#consent-people').replaceChildren();
      $('#consent-section').hidden = true;
      for (const id of ['gps', 'photos', 'note']) openSection($('#' + id + '-section'), false);
      typeFields();
      $('#save-feedback').dataset.state = 'success';
      $('#save-feedback').dataset.entryId = id;
      $('#save-feedback').textContent =
        'Success: entry and photos saved safely on this device. They will sync when connected. You can record another entry now.';
      $('#save-feedback').focus();
      notice('Saved safely on this device.');
      await renderQueue();
      if ('serviceWorker' in navigator) {
        try {
          const registration = await navigator.serviceWorker.getRegistration('/field/');
          if (registration && 'sync' in registration) await registration.sync.register('srca-field-outbox');
        } catch {
          /* Foreground/manual sync remains available if background registration is unsupported. */
        }
      }
      if (navigator.onLine) await sync();
    } catch (error) {
      const message =
        error.name === 'QuotaExceededError'
          ? 'Device storage is full. Nothing was marked as saved. Free space or sync existing entries, then try again.'
          : error.message;
      if (locallySaved) {
        $('#save-feedback').dataset.state = 'success';
        $('#save-feedback').textContent =
          'Your entry was saved on this device. Sync or display could not finish; check Saved entries before recording it again.';
        notice(message);
      } else showErrors([{ message }]);
    } finally {
      button.disabled = false;
      renderReadiness();
    }
  }
  async function start() {
    connection();
    $('#entry-date').value = today();
    $('#entry-date').max = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Pacific/Guadalcanal',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    typeFields();
    try {
      bootstrap = await q.get('bootstrap');
      try {
        bootstrap = await q.bootstrap();
        authenticated = true;
      } catch (error) {
        notice(
          !bootstrap
            ? 'Sign in online once to load your project list, then return here.'
            : navigator.onLine
              ? error.message
              : 'Offline: using the project list saved on this device. New entries save here and sync later.',
        );
      }
      if (bootstrap) {
        const role = String(bootstrap.user.role || '').replaceAll('-', ' ');
        syncState = authenticated
          ? 'Signed in · ready to sync'
          : 'Using saved account · sign-in not confirmed';
        connection();
        $('#identity').textContent =
          `${bootstrap.user.display_name} · ${role.charAt(0).toUpperCase()}${role.slice(1)}`;
        $('#device-status').textContent = bootstrap.fieldDevice
          ? 'This personal phone is remembered until ' +
            new Date(bootstrap.fieldDevice.expiresAt).toLocaleDateString() +
            '. Admin access still requires its normal sign-in.'
          : 'To remember field access, sign in and select the 30-day personal-phone option.';
        typeFields();
        // Copies saved before canSubmit was cached have no value: allow saving on the device; the server checks on sync.
        $('#entry-fields').disabled = bootstrap.canSubmit === false;
        if (bootstrap.canSubmit === false)
          notice(
            'Your account is read-only. Ask an administrator for field submission permission to record entries.',
          );
      }
      if (!bootstrap) {
        $('#identity').textContent = 'Sign in online to confirm your account.';
        $('#account-settings').open = true;
      }
      await renderQueue();
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.register('/field/sw.js', { scope: '/field/' });
        navigator.serviceWorker.addEventListener('message', () => renderQueue());
      }
      if (navigator.onLine && bootstrap) await sync();
      renderReadiness();
    } catch {
      notice(
        'Device storage is unavailable. Use a regular browser window with storage enabled before recording entries.',
      );
    }
  }
  $('#activity-kind').addEventListener('change', () => {
    clearErrors();
    typeFields();
    renderReadiness();
  });
  $('#forget-phone').addEventListener('click', async () => {
    try {
      const data = await q.bootstrap();
      const response = await fetch('/api/field/device/forget', {
        method: 'POST',
        headers: { 'X-CSRF-Token': data.csrf },
      });
      if (!response.ok) throw Error('Could not forget the phone. Reconnect and try again.');
      $('#device-status').textContent =
        'Remembered access removed. Saved entries are kept. Your current short sign-in remains active.';
      notice('Phone forgotten. Your saved entries are kept.');
    } catch (error) {
      notice(error.message);
    }
  });
  $('#entry-type').addEventListener('change', () => {
    clearErrors();
    typeFields();
    renderReadiness();
  });
  $('#photos-have-people').addEventListener('change', (event) => {
    $('#consent-section').hidden = !event.target.checked;
    if (event.target.checked && !$('#consent-people').children.length) addPerson();
  });
  $('#clear-photos').addEventListener('click', () => {
    $('#photos').value = '';
    clearErrors();
    renderReadiness();
  });
  $('#add-person').addEventListener('click', addPerson);
  $('#entry-form').addEventListener('submit', save);
  $('#sync').addEventListener('click', sync);
  $('#entry-form').addEventListener('input', renderReadiness);
  $('#entry-form').addEventListener('change', renderReadiness);
  $('#get-location').addEventListener('click', () => {
    if (!navigator.geolocation) return notice('GPS is unavailable. Add a location note instead.');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        location = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        $('#gps-status').textContent =
          `GPS captured (accuracy approximately ${Math.round(position.coords.accuracy)} metres).`;
        renderReadiness();
      },
      () => {
        $('#gps-status').textContent =
          'GPS was unavailable or permission was declined. Add a location note instead.';
        renderReadiness();
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 },
    );
  });
  // Back online: refresh the account's access (it may have changed) before syncing.
  window.addEventListener('online', async () => {
    connection();
    try {
      bootstrap = await q.bootstrap();
      $('#entry-fields').disabled = bootstrap.canSubmit === false;
    } catch {
      /* sync() reports access problems */
    }
    sync();
  });
  window.addEventListener('offline', connection);
  window.addEventListener('focus', () => {
    if (navigator.onLine && bootstrap) sync();
  });
  start();
})();
