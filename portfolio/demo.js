/* Portfolio only: fictional records live in this browser. No API, credentials or provider calls. */
(() => {
  'use strict';
  const KEY = 'srca-portfolio-v1';
  const stages = ['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'];
  const owners = ['Demo · Nick', 'Demo · Jackson', 'Demo · Tanner', 'Demo · Tye'];
  const colors = ['#3979c8', '#a56a19', '#8c5bb5', '#27855a', '#7b8595'];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const option = (value, selected) => `<option${value === selected ? ' selected' : ''}>${esc(value)}</option>`;
  const today = () => new Date().toISOString().slice(0, 10);
  const stamp = () => new Date().toLocaleString();
  const seed = () => ({
    role: 'Admin', heading: '',
    leads: [
      ['Maya Collins', 'Harbor Learning Fund', 'Donor', 'Education'],
      ['Evan Reed', 'Island Bridge Foundation', 'Funder', 'Water & shelter'],
      ['Lena Brooks', 'Pacific Skills Collective', 'Business', 'Job creation'],
      ['Noah Bennett', 'Individual supporter', 'Donor', 'Education'],
      ['Ava Grant', 'Coastal University', 'University', 'Water & shelter'],
      ['Owen Clarke', 'Bright Steps Fund', 'Donor', 'Education'],
      ['Sofia Hayes', 'ToolShare Partners', 'Business', 'Job creation'],
      ['Lucas Turner', 'Individual supporter', 'Donor', 'Job creation'],
      ['Grace Morgan', 'Community Volunteers', 'Volunteer', 'Education'],
      ['Eli Parker', 'Small Enterprise Network', 'Business', 'Job creation']
    ].map(([name, organization, type, pillar], n) => ({ id: 'sample-' + n, name, organization, type, pillar, stage: stages[n % 5], owner: owners[n % 4], email: name.toLowerCase().replace(' ', '.') + '@example.test', phone: '+1 202 555 01' + String(n).padStart(2, '0'), giving: n % 5 === 3 ? 250 : 0, responses: n % 3, archived: false, activity: [{ kind: 'Inquiry', text: 'Fictional inquiry: We would like to discuss supporting this focus area. What would be most useful?', date: 'Sample intake' }] })),
    reports: [
      ['School-material check-in', 'Education support', 'School support project', 24, 'Pending'],
      ['Water-tank handover', 'Water & shelter work', 'Water and shelter project', 18, 'Pending'],
      ['Bookkeeping workshop', 'Training & employment', 'Employment training project', 14, 'Pending'],
      ['Business monthly check-in', 'Business check-in', 'Community business pilot', 4, 'Approved'],
      ['Home repair progress', 'Water & shelter work', 'Water and shelter project', 9, 'Rejected']
    ].map(([summary, type, project, people, status], n) => ({ id: 'report-' + n, summary, type, project, people, status, date: today(), hours: 4, note: 'FICTIONAL: Coordinator reviewed supplies and agreed on next steps.', next: 'Follow up next week.', location: 'Illustrative Honiara area', photos: [], owner: owners[n % 4] })),
    queue: [], content: [{ title: 'Home headline', text: 'Good work, connected.' }, { title: 'Education', text: 'Practical support helps students stay in school.' }, { title: 'Job creation', text: 'Build skills, find work and grow locally led businesses.' }]
  });
  let state;
  try { state = JSON.parse(localStorage.getItem(KEY)); if (!Array.isArray(state?.leads) || !Array.isArray(state?.reports)) state = seed(); } catch { state = seed(); }
  function announce(message) {
    let status = document.getElementById('demo-announcement');
    if (!status) { status = document.createElement('div'); status.id = 'demo-announcement'; status.setAttribute('role', 'status'); document.body.append(status); }
    status.textContent = message;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch { announce('This browser could not save the demo. Free some storage or remove a photo and try again.'); return false; }
  }
  const write = () => state.role === 'Admin' || state.role === 'Editor';
  const readonly = () => !write() ? ' disabled' : '';
  const banner = document.createElement('aside');
  banner.className = 'portfolio-notice';
  banner.innerHTML = '<strong>Student portfolio demo</strong><span>Fictional admin data · changes stay in this browser · no real donations or messages.</span><a href="/demo">Try the workspace</a><a href="https://github.com/NickWhite0918/srca-intex-2026" target="_blank" rel="noopener">View source ↗</a><button type="button" data-reset-demo>Reset demo</button>';
  document.body.prepend(banner);
  document.querySelector('[data-reset-demo]').addEventListener('click', () => {
    if (confirm('Reset fictional records and locally saved demo entries in this browser?')) { state = seed(); save(); location.href = '/demo'; }
  });
  // No public form, including the original giving/pitch forms, contacts a backend in the archive.
  if (!document.body.hasAttribute('data-portfolio-workspace')) {
    document.addEventListener('submit', event => { event.preventDefault(); event.stopImmediatePropagation(); announce('Portfolio demonstration only. Nothing was sent and no payment was taken. Try the sample workspace to explore the workflow.'); }, true);
    document.querySelectorAll('a[href="/login"],.site-footer a[href="/demo"]').forEach(link => { link.href = '/demo'; link.textContent = 'Explore staff demo'; });
    if (location.pathname === '/' && state.heading) document.querySelector('h1').textContent = state.heading;
    return;
  }
  const root = document.getElementById('demo-workspace');
  const route = location.pathname.replace(/\/$/, '') || '/';
  let view = new URLSearchParams(location.search).get('view') || 'board';
  let filters = { q: '', type: '', stage: '', owner: '', archived: false };
  let reviewStatus = 'All';
  function heading(title, text) { return `<p class="demo-kicker">Solomon Rise & Care · sample workspace</p><h1>${esc(title)}</h1><p class="demo-subtitle">${esc(text)}</p>`; }
  const count = status => state.reports.filter(report => report.status === status).length;
  function overview() {
    return heading('Overview', 'Explore the completed project with a safe, browser-only demonstration. Every person, gift and field report below is fictional.') +
      `<div class="demo-grid"><a class="demo-panel" href="/admin/contacts"><div class="demo-figure">${state.leads.filter(l => !l.archived).length}</div>Donors & Partners</a><a class="demo-panel" href="/admin/review"><div class="demo-figure">${count('Pending')}</div>Reports awaiting review</a><a class="demo-panel" href="/field"><div class="demo-figure">${state.queue.length}</div>Locally saved field entries</a></div><section class="demo-panel"><h2>A quick demo path</h2><ol><li>Open Donors & Partners, move a card and record a response.</li><li>Open the Field app, save a fictional report, then simulate sync.</li><li>Approve that report on Review.</li><li>Preview roles on Team or edit a sample heading in Site content.</li></ol><p>Nick White, Jackson, Tanner and Tye built this project for INTEX 2026. The original application uses Node, Express, EJS and PostgreSQL; this archive runs without a server.</p><a href="/admin/help">Architecture, source and demo limits →</a></section>`;
  }
  function selectedLeads() {
    return state.leads.filter(lead => Boolean(lead.archived) === filters.archived && (!filters.q || [lead.name, lead.organization, lead.email].join(' ').toLowerCase().includes(filters.q.toLowerCase())) && (!filters.type || lead.type === filters.type) && (!filters.stage || lead.stage === filters.stage) && (!filters.owner || lead.owner === filters.owner));
  }
  function leadCard(lead) {
    return `<article class="demo-lead" draggable="${write()}" data-lead="${esc(lead.id)}" style="--stage:${colors[stages.indexOf(lead.stage)]}"><a href="/admin/contacts?id=${esc(lead.id)}">${esc(lead.name)}</a><small>${esc(lead.owner)}</small><details><summary>Details & move</summary><p>${esc(lead.organization)}<br>${esc(lead.type)} · ${esc(lead.pillar)}</p><p>${esc(lead.email)}<br>${esc(lead.phone)}</p><small>${lead.responses} responses · $${lead.giving} sample giving</small><label>Move to<select data-stage="${esc(lead.id)}"${readonly()}>${stages.map(s => option(s, lead.stage)).join('')}</select></label></details></article>`;
  }
  function contacts() {
    const id = new URLSearchParams(location.search).get('id');
    if (id) return leadDetail(state.leads.find(lead => lead.id === id));
    const leads = selectedLeads();
    const select = (key, title, values) => `<label>${title}<select data-filter="${key}"><option value="">All</option>${values.map(value => option(value, filters[key])).join('')}</select></label>`;
    return heading('Donors & Partners', 'Manage a fictional relationship from first inquiry to ongoing support. Drag cards or use the keyboard-accessible Move to control.') +
      `<div class="demo-filters"><label>Search<input data-search value="${esc(filters.q)}" placeholder="Name, organization or email"></label>${select('type', 'Type', ['Donor', 'Funder', 'Business', 'University', 'Volunteer'])}${select('stage', 'Stage', stages)}${select('owner', 'Owner', owners)}<button data-view="${view === 'board' ? 'list' : 'board'}">${view === 'board' ? 'List view' : 'Board view'}</button></div><p>${leads.length} matching sample relationships${!write() ? ' · Read-only role preview' : ''}</p>` +
      (view === 'board' ? `<div class="demo-board">${stages.map(stage => `<section class="demo-column" data-drop="${esc(stage)}"><h2>${esc(stage)} · ${leads.filter(l => l.stage === stage).length}</h2>${leads.filter(l => l.stage === stage).map(leadCard).join('')}</section>`).join('')}</div>` : `<div class="demo-panel demo-table"><table><thead><tr><th>Name</th><th>Type</th><th>Stage</th><th>Owner</th><th>Responses</th></tr></thead><tbody>${leads.map(l => `<tr><td><a href="?id=${esc(l.id)}">${esc(l.name)}</a></td><td>${esc(l.type)}</td><td>${esc(l.stage)}</td><td>${esc(l.owner)}</td><td>${l.responses}</td></tr>`).join('')}</tbody></table></div>`) +
      `<div class="demo-actions"><button data-new-lead${readonly()}>New sample contact</button><button data-archive-view>${filters.archived ? 'View active' : 'View archived'} records</button></div>`;
  }
  function leadDetail(lead) {
    if (!lead) return heading('Contact not found', 'Return to Donors & Partners to choose a sample contact.');
    return `<a href="/admin/contacts">← Donors & Partners</a>` + heading(lead.name, lead.organization) +
      `<div class="demo-detail"><section class="demo-panel"><h2>Activity · ${lead.responses} responses</h2><ul class="demo-timeline">${lead.activity.map(item => `<li><strong>${esc(item.kind)}</strong><small>${esc(item.date)}</small><p>${esc(item.text)}</p></li>`).join('')}</ul><form data-note="${esc(lead.id)}"><label>Add a sample note or response<textarea name="text" required maxlength="1200"${readonly()}></textarea></label><label class="demo-check"><input type="checkbox" name="response"${readonly()}>Record this as a staff response</label><button${readonly()}>Save activity</button></form></section><aside class="demo-panel"><h2>Relationship</h2><p>${esc(lead.email)}<br>${esc(lead.phone)}</p><p>${esc(lead.type)} · ${esc(lead.pillar)}</p><label>Owner<select data-owner="${esc(lead.id)}"${readonly()}>${owners.map(owner => option(owner, lead.owner)).join('')}</select></label><label>Pipeline stage<select data-stage="${esc(lead.id)}"${readonly()}>${stages.map(stage => option(stage, lead.stage)).join('')}</select></label><h3>Giving</h3><p>$${lead.giving} USD · fictional gifts</p><button data-archive="${esc(lead.id)}"${readonly()}>${lead.archived ? 'Restore' : 'Archive'} contact</button></aside></div>`;
  }
  function reportDetail(report) {
    return `<a href="/admin/review">← Review</a>` + heading(report.summary, `${report.project} · ${report.date} · ${report.status}`) + `<div class="demo-detail"><section class="demo-panel"><h2>Field report</h2><p>${esc(report.type)} · ${esc(report.people)} service encounters · ${esc(report.hours)} staff hours</p><p>${esc(report.note)}</p><h3>Next steps</h3><p>${esc(report.next)}</p><div class="demo-grid demo-photo">${(report.photos || []).map(photo => /^data:image\/(jpeg|png|webp);base64,/.test(photo) ? `<img src="${esc(photo)}" alt="Photo saved locally by this demo visitor">` : '').join('')}</div><p class="demo-muted">Example location only; no beneficiary address or real field GPS is published.</p><iframe title="Illustrative Honiara area" class="demo-map" loading="lazy" src="https://www.openstreetmap.org/export/embed.html?bbox=159.93%2C-9.45%2C159.98%2C-9.41&amp;layer=mapnik"></iframe></section><aside class="demo-panel"><h2>Review decision</h2><p>Submitted by ${esc(report.owner)}</p><form data-review="${esc(report.id)}"><label>Decision<select name="status"${readonly()}>${['Pending', 'Approved', 'Rejected'].map(status => option(status, report.status)).join('')}</select></label><label>Review note<textarea name="note" maxlength="1000"${readonly()}>${esc(report.reviewNote || '')}</textarea></label><button${readonly()}>Save sample review</button></form><p class="demo-muted">Approval changes this demo only. Public impact figures are not increased.</p></aside></div>`;
  }
  function review() {
    const id = new URLSearchParams(location.search).get('id');
    if (id) return reportDetail(state.reports.find(report => report.id === id) || state.reports[0]);
    const reports = state.reports.filter(report => reviewStatus === 'All' || report.status === reviewStatus);
    return heading('Review', 'Check sample field reports, supporting information and next steps before approving results.') + `<div class="demo-actions">${['All', 'Pending', 'Approved', 'Rejected'].map(status => `<button data-review-filter="${status}" aria-pressed="${status === reviewStatus}">${status} · ${status === 'All' ? state.reports.length : count(status)}</button>`).join('')}</div><div class="demo-panel demo-table"><table><thead><tr><th>Report</th><th>Project</th><th>Date</th><th>Status</th></tr></thead><tbody>${reports.map(report => `<tr><td><a href="?id=${esc(report.id)}">${esc(report.summary)}</a></td><td>${esc(report.project)}</td><td>${esc(report.date)}</td><td>${esc(report.status)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function field() {
    const savedId = new URLSearchParams(location.search).get('saved');
    const saved = state.queue.find(entry => entry.id === savedId);
    if (saved) return `<a href="/field">← Field app</a>` + heading(saved.summary, 'Saved in this browser; not yet synced to the sample review workspace.') + `<div class="demo-panel"><p>${esc(saved.type)} · ${esc(saved.date)}</p><p>${esc(saved.people)} service encounters · ${esc(saved.hours)} hours</p><p>${esc(saved.note)}</p><p>${esc(saved.next)}</p><p>${saved.photos.length} local photo(s)</p></div>`;
    return heading('Field app', 'Record a fictional activity. Save it locally, then simulate sync to the review queue. This demo does not upload to SRCA.') + `<form class="demo-panel demo-form" data-field><label>Activity<select name="type" required>${['Education support', 'Water & shelter work', 'Family support visit', 'Training & employment', 'Business check-in'].map(type => option(type)).join('')}</select></label><label>Date<input name="date" type="date" value="${today()}" required max="${today()}"></label><label>What happened?<input name="summary" maxlength="180" required placeholder="e.g. School-material handover and attendance follow-up"></label><div class="demo-grid"><label>People served (encounters)<input name="people" type="number" min="0" max="100000" required placeholder="24"></label><label>Staff hours<input name="hours" type="number" min="0" max="1000" step="0.25" required placeholder="4"></label></div><label>Next steps<textarea name="next" maxlength="1000" placeholder="What needs follow-up?"></textarea></label><div class="demo-grid"><details><summary>Location</summary><p>This public demo uses an illustrative town-level point. It never requests your GPS.</p><label>Location description<input name="location" maxlength="180" placeholder="Illustrative Honiara area"></label></details><details><summary>Photos</summary><p>Use a sample or non-personal image only. Images remain in this browser.</p><label>Add sample photo<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label></details></div><details><summary>Additional staff note</summary><label>Sample note<textarea name="note" maxlength="1200"></textarea></label></details><p data-field-error class="demo-error" role="alert"></p><button>Save on this device</button></form><section class="demo-panel"><div class="demo-heading"><h2>Locally saved · ${state.queue.length}</h2><button data-sync${state.queue.length ? '' : ' disabled'}>Simulate sync to Review</button></div><p class="demo-muted">${navigator.onLine ? 'Browser is online.' : 'Browser is offline.'} This action moves fictional entries between local demo lists; it does not test the original server sync.</p>${state.queue.map(entry => `<p><a href="?saved=${esc(entry.id)}">${esc(entry.summary)}</a> · ${esc(entry.date)}</p>`).join('') || '<p>No entries waiting.</p>'}</section>`;
  }
  function content() {
    return heading('Site content', 'Try editing sample wording. The home headline preview updates for this browser only; no code or shared content is deployed.') + state.content.map((item, n) => `<details class="demo-panel"><summary>${esc(item.title)}</summary><form data-content="${n}"><label>Wording<textarea name="text" required maxlength="300"${readonly()}>${esc(item.text)}</textarea></label><button${readonly()}>Save local preview</button></form></details>`).join('') + '<p><a href="/">Open public home preview →</a></p>';
  }
  function team() {
    return heading('Team', 'Role preview demonstrates the original separation of duties. These are fictional identities, not real staff accounts.') + `<section class="demo-panel"><label>Preview role<select data-role>${['Admin', 'Editor', 'Viewer', 'Field worker'].map(role => option(role, state.role)).join('')}</select></label><p>Admin: all demo tools. Editor: relationships, review and content. Viewer: read-only records. Field worker: field capture and resources. This is a UI simulation, not an authentication system.</p><p>Switch back to Admin here at any time. The original application's permissions and MFA implementation remain in the source archive.</p></section><div class="demo-grid">${owners.map((owner, n) => `<article class="demo-panel"><h2>${esc(owner)}</h2><p>${['Admin', 'Editor', 'Editor', 'Viewer'][n]}</p><span class="demo-progress">Fictional staff card</span></article>`).join('')}</div>`;
  }
  function help() {
    return heading('Project resources', 'A portfolio archive of the team’s completed INTEX project.') + `<div class="demo-grid"><section class="demo-panel"><h2>Original application</h2><p>Node 24, Express, EJS, PostgreSQL, ordinary browser JavaScript. AWS Beanstalk hosted the server; RDS stored records and private S3 held photos.</p><p>The field PWA used IndexedDB, resumable uploads, server receipts and staff approval. Roles, MFA, consent checks and audit events protected live records.</p><a href="https://github.com/NickWhite0918/srca-intex-2026" target="_blank" rel="noopener">Source, original code and documentation ↗</a></section><section class="demo-panel"><h2>This free archive</h2><p>Public pages are pre-rendered from repository templates with illustrative data. Admin interactions use fictional browser-local records. No login, real payment, messages, AI API, deployment or database recovery is connected.</p><p>Nothing entered here is shared with teammates. Reset demo clears this browser’s sample records. This demo is not an official SRCA operating service.</p></section></div><p><strong>Team:</strong> Nick White, Jackson, Tanner and Tye. Each teammate can share the same portfolio link and describe their own contribution.</p>`;
  }
  function render() {
    const denied = (route === '/admin/team' && state.role !== 'Admin') ? false : (state.role === 'Field worker' && !['/field', '/admin/team', '/admin/help', '/demo', '/admin'].includes(route));
    root.innerHTML = denied ? heading('Role preview', 'The Field worker preview does not show CRM or review records. Open Team to switch back to Admin.') : route === '/admin/contacts' ? contacts() : route === '/admin/review' ? review() : route === '/field' ? field() : route === '/admin/content' ? content() : route === '/admin/team' ? team() : route === '/admin/help' || route === '/admin/pitches' ? help() : overview();
    document.querySelectorAll('.workspace-sections a').forEach(link => {
      const href = link.getAttribute('href');
      link.hidden = state.role === 'Field worker' && !['/admin', '/field', '/admin/team', '/admin/help'].includes(href);
      if (href === route) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
    bind();
  }
  function move(id, stage) {
    if (!write() || !stages.includes(stage)) return;
    const lead = state.leads.find(item => item.id === id); if (!lead) return;
    lead.stage = stage; lead.activity.unshift({ kind: 'Stage changed', text: stage, date: stamp() }); save(); render(); announce('Sample relationship moved to ' + stage + '.');
  }
  function bind() {
    root.querySelector('[data-search]')?.addEventListener('input', event => {
      const selection = event.target.selectionStart; filters.q = event.target.value; render(); const input = root.querySelector('[data-search]'); input.focus(); input.setSelectionRange(selection, selection);
    });
    root.querySelectorAll('[data-filter]').forEach(select => select.addEventListener('change', () => { filters[select.dataset.filter] = select.value; render(); }));
    root.querySelector('[data-view]')?.addEventListener('click', event => { view = event.target.dataset.view; render(); });
    root.querySelector('[data-archive-view]')?.addEventListener('click', () => { filters.archived = !filters.archived; render(); });
    root.querySelectorAll('[data-stage]').forEach(select => select.addEventListener('change', () => move(select.dataset.stage, select.value)));
    root.querySelector('[data-owner]')?.addEventListener('change', event => { if (!write()) return; state.leads.find(l => l.id === event.target.dataset.owner).owner = event.target.value; save(); announce('Sample owner updated.'); });
    root.querySelectorAll('[data-lead]').forEach(card => {
      card.addEventListener('dragstart', event => event.dataTransfer.setData('text/plain', card.dataset.lead));
      card.addEventListener('click', event => { if (!event.target.closest('a,details,button,input,select')) location.href = '/admin/contacts?id=' + encodeURIComponent(card.dataset.lead); });
    });
    root.querySelectorAll('[data-drop]').forEach(column => { column.addEventListener('dragover', event => event.preventDefault()); column.addEventListener('drop', event => { event.preventDefault(); move(event.dataTransfer.getData('text/plain'), column.dataset.drop); }); });
    root.querySelector('[data-note]')?.addEventListener('submit', event => { event.preventDefault(); if (!write()) return; const form = event.target; const text = form.elements.text.value.trim(); if (!text) return; const lead = state.leads.find(l => l.id === form.dataset.note); const response = form.elements.response.checked; lead.activity.unshift({ kind: response ? 'Staff response' : 'Staff note', text, date: stamp() }); if (response) lead.responses++; save(); render(); announce('Sample activity saved.'); });
    root.querySelector('[data-archive]')?.addEventListener('click', event => { if (!write()) return; const lead = state.leads.find(l => l.id === event.target.dataset.archive); if (confirm((lead.archived ? 'Restore' : 'Archive') + ' this fictional contact?')) { lead.archived = !lead.archived; save(); render(); announce('Sample contact ' + (lead.archived ? 'archived.' : 'restored.')); } });
    root.querySelector('[data-new-lead]')?.addEventListener('click', () => { if (!write()) return; const name = prompt('Name for a fictional sample contact (do not enter personal information):'); if (!name?.trim()) return; state.leads.unshift({ id: crypto.randomUUID(), name: name.trim().slice(0, 100), organization: 'Sample supporter', type: 'Donor', pillar: 'Education', stage: 'New', owner: owners[0], email: 'sample@example.test', phone: '+1 202 555 0100', giving: 0, responses: 0, archived: false, activity: [{ kind: 'Created', text: 'Fictional contact created in this browser.', date: stamp() }] }); save(); render(); });
    root.querySelectorAll('[data-review-filter]').forEach(button => button.addEventListener('click', () => { reviewStatus = button.dataset.reviewFilter; render(); }));
    root.querySelector('[data-review]')?.addEventListener('submit', event => { event.preventDefault(); if (!write()) return; const report = state.reports.find(r => r.id === event.target.dataset.review); report.status = event.target.elements.status.value; report.reviewNote = event.target.elements.note.value; save(); render(); announce('Sample review saved.'); });
    root.querySelectorAll('[data-content]').forEach(form => form.addEventListener('submit', event => { event.preventDefault(); if (!write()) return; state.content[Number(form.dataset.content)].text = form.elements.text.value; if (form.dataset.content === '0') state.heading = form.elements.text.value; save(); announce('Wording saved in this browser only.'); }));
    root.querySelector('[data-role]')?.addEventListener('change', event => { state.role = event.target.value; save(); render(); announce('Previewing ' + state.role + '. No real permissions changed.'); });
    root.querySelector('[data-field]')?.addEventListener('submit', async event => {
      event.preventDefault(); const form = event.target; const values = Object.fromEntries(new FormData(form)); const error = root.querySelector('[data-field-error]');
      if (!values.summary.trim() || !values.date || values.date > today() || values.people === '' || values.hours === '') { error.textContent = 'Add a description, date (today or earlier), people served and staff hours.'; return; }
      let photos = []; const photo = form.elements.photo.files[0];
      if (photo?.size) {
        if (photo.size > 1500000 || !['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) { error.textContent = 'Choose a JPEG, PNG or WebP image smaller than 1.5 MB.'; return; }
        try { photos = [await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(photo); })]; } catch { error.textContent = 'Could not read that photo. Try another image.'; return; }
      }
      const entry = { id: crypto.randomUUID(), summary: values.summary.trim(), type: values.type, date: values.date, people: Number(values.people), hours: Number(values.hours), note: values.note || 'No additional note.', next: values.next || 'No follow-up recorded.', location: values.location || 'Illustrative Honiara area', photos, owner: owners[0], project: values.type + ' · sample project', status: 'Pending' };
      state.queue.push(entry); if (!save()) { state.queue.pop(); return; } render(); announce('Entry saved on this device. You can open it below or simulate sync to Review.');
    });
    root.querySelector('[data-sync]')?.addEventListener('click', () => { const old = structuredClone(state); const number = state.queue.length; for (const entry of state.queue) if (!state.reports.some(report => report.id === entry.id)) state.reports.unshift(entry); state.queue = []; if (!save()) { state = old; return; } render(); announce(number + ' sample report(s) moved to Review in this browser.'); });
  }
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/portfolio-sw.js').catch(() => {});
})();
