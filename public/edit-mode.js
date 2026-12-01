// Edit mode (signed-in editors and admins). Every part of a public page marked with data-edit gets an outline
// and an Edit button. The button opens that part's editor (/admin/content) in a side panel. After saving, the
// page reloads: a published change shows as live, and a draft opens as a staff-only preview of this page.
(function () {
  const parts = [...document.querySelectorAll('[data-edit]')];
  const wholePage = [...document.querySelectorAll('[data-edit-all]')];
  if (!parts.length && !wholePage.length) return;

  const panel = document.createElement('dialog');
  panel.className = 'edit-panel';
  panel.setAttribute('aria-label', 'Edit this part of the page');
  panel.innerHTML = '<div class="edit-panel-bar"><strong class="edit-panel-title"></strong><button type="button" class="edit-panel-close">Close</button></div><iframe class="edit-panel-frame" title="Content editor"></iframe>';
  document.body.append(panel);
  const frame = panel.querySelector('iframe');
  const close = () => { panel.close(); frame.src = 'about:blank'; };
  panel.querySelector('.edit-panel-close').addEventListener('click', close);
  panel.addEventListener('cancel', close);

  const open = (target, label) => {
    panel.querySelector('.edit-panel-title').textContent = label || 'Edit';
    frame.src = `/admin/content/open?target=${encodeURIComponent(target)}&embed=1`;
    panel.showModal();
  };
  // Banner buttons open all the fixed wording on this page (or the shared footer) in one editor.
  wholePage.forEach(button => button.addEventListener('click', () => open(button.dataset.editAll, button.dataset.editLabel)));

  parts.forEach(part => {
    // Photos can't hold a button, so their button sits on the photo's container.
    const host = part.tagName === 'IMG' ? part.parentElement : part;
    if (getComputedStyle(host).position === 'static') host.classList.add('edit-host');
    part.classList.add('edit-target');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `edit-button${part.tagName === 'IMG' ? ' is-photo' : ''}`;
    button.innerHTML = '<span aria-hidden="true">✎</span> Edit';
    button.setAttribute('aria-label', `Edit ${part.dataset.editLabel || 'this part'}`);
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      open(part.dataset.edit, part.dataset.editLabel);
    });
    host.prepend(button);
  });

  // Messages from the editor inside the panel (public/content-embed.js), same origin only.
  window.addEventListener('message', event => {
    if (event.origin !== window.location.origin || event.data?.type !== 'srca-content') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('preview');
    if (event.data.status === 'saved' && /^[a-f0-9-]{36}$/.test(event.data.previewId || '')) url.searchParams.set('preview', event.data.previewId);
    window.location.assign(url.toString());
  });
})();
