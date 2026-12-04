// Board behavior (drag and drop, Move forms, Load more). initBoard runs on load and again after the Board/List
// switch swaps the results in place (public/crm-view.js).
function initCrmBoard() {
  const region = document.querySelector('#crm-board-region');
  if (!region || region.dataset.ready) return;
  const feedback = document.querySelector('#crm-feedback');
  const errorBox = document.querySelector('#crm-error');
  let dragged = null, busy = false, ignoreCardClickUntil = 0;
  region.addEventListener('click', event => {
    const card = event.target.closest('.crm-card');
    if (!card || busy || Date.now() < ignoreCardClickUntil || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || window.getSelection()?.toString()) return;
    if (event.target.closest('a,button,input,select,textarea,label,summary,form')) return;
    card.querySelector('h3 a')?.click();
  });
  const query = () => new URLSearchParams(window.location.search);
  function announce(message, error = false) {
    feedback.textContent = error ? '' : message;
    errorBox.hidden = !error;
    errorBox.textContent = error ? message : '';
  }
  async function json(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', ...options });
    const result = await response.json().catch(() => ({ error: 'We could not read the server response. Refresh the board before retrying.' }));
    if (!response.ok) throw Object.assign(new Error(result.error || 'The request failed.'), { status: response.status });
    return result;
  }
  function setBusy(value) {
    busy = value;
    region.setAttribute('aria-busy', String(value));
    region.querySelectorAll('button, select').forEach(control => { control.disabled = value; });
    region.querySelectorAll('.crm-card').forEach(card => { card.draggable = !value && Boolean(card.querySelector('.crm-move-form')); });
  }
  async function refreshBoard(contactId) {
    const scroll = region.querySelector('.crm-board')?.scrollLeft || 0;
    const result = await json('/api/crm/board?' + query());
    // These fragments are server-rendered EJS with escaped values, never user-supplied HTML.
    region.innerHTML = result.html;
    document.querySelector('#crm-total').textContent = String(result.total);
    region.querySelector('.crm-board').scrollLeft = scroll;
    const card = [...region.querySelectorAll('.crm-card')].find(item => item.dataset.contactId === contactId);
    (card?.querySelector('h3 a') || region).focus({ preventScroll: true });
  }
  async function move(card, status) {
    if (busy) return;
    if (status === card.dataset.status) { announce('This contact is already in '+status+'.'); return; }
    const form = card.querySelector('.crm-move-form');
    if (!form) return;
    setBusy(true);
    announce('Saving stage…');
    let saved = false;
    try {
      await json(`/api/crm/contacts/${card.dataset.contactId}/stage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': form.elements._csrf.value },
        body: JSON.stringify({ status, version: Number(card.dataset.version) }),
      });
      saved = true;
      await refreshBoard(card.dataset.contactId);
      announce(`Contact moved to ${status}.`);
    } catch (error) {
      if (saved) announce('The stage was saved, but the board could not refresh. Reload the page to see the latest records.', true);
      else if (error.status === 409) {
        try { await refreshBoard(card.dataset.contactId); } catch { /* Keep the existing board and expose the refresh instruction. */ }
        announce('This record changed in another session or received a new inquiry. Review the latest board before trying again.', true);
      } else {
        // The card stays in its original column; no optimistic success is shown.
        const select = form.elements.status;
        select.value = card.dataset.status;
        announce(error.message, true);
      }
    } finally { setBusy(false); }
  }
  region.addEventListener('submit', event => {
    const form = event.target.closest('.crm-move-form');
    if (!form) return;
    event.preventDefault();
    move(form.closest('.crm-card'), form.elements.status.value);
  });
  region.addEventListener('dragstart', event => {
    const card = event.target.closest('.crm-card');
    if (busy || !card?.querySelector('.crm-move-form') || event.target.closest('input,select,button,summary,.crm-contact-info a')) return event.preventDefault();
    dragged = card;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', card.dataset.contactId);
    card.classList.add('crm-dragging');
  });
  region.addEventListener('dragover', event => {
    const column = event.target.closest('.crm-column');
    if (!dragged || !column || busy) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    region.querySelectorAll('.crm-drop-target').forEach(item => item.classList.remove('crm-drop-target'));
    column.classList.add('crm-drop-target');
  });
  function endDrag() {
    ignoreCardClickUntil = Date.now() + 350;
    region.querySelectorAll('.crm-dragging,.crm-drop-target').forEach(item => item.classList.remove('crm-dragging', 'crm-drop-target'));
    dragged = null;
  }
  region.addEventListener('drop', event => {
    const column = event.target.closest('.crm-column');
    if (!dragged || !column) return;
    event.preventDefault();
    const card = dragged, status = column.dataset.stage;
    endDrag();
    move(card, status);
  });
  region.addEventListener('dragend', endDrag);
  region.addEventListener('click', async event => {
    const link = event.target.closest('.crm-load-more');
    if (!link) return;
    event.preventDefault();
    if (busy || link.dataset.loading) return;
    link.dataset.loading = 'true';
    link.setAttribute('aria-disabled', 'true');
    const params = query();
    params.set('status', link.dataset.stage);
    params.set('page', link.dataset.nextPage);
    announce('Loading more records…');
    try {
      const data = await json('/api/crm/contacts?' + params);
      if (busy || !link.isConnected) return; // A concurrent stage save will refresh all columns.
      const list = link.closest('.crm-column').querySelector('.crm-cards');
      const template = document.createElement('template');
      template.innerHTML = data.html;
      const ids = new Set([...list.querySelectorAll('.crm-card')].map(card => card.dataset.contactId));
      [...template.content.children].forEach(card => { if (!ids.has(card.dataset.contactId)) list.append(card); });
      if (!data.hasMore) { link.hidden = true; region.focus({ preventScroll: true }); }
      else link.dataset.nextPage = String(data.page + 1);
      announce('More records loaded.');
    } catch (error) { announce(error.message, true); }
    finally { delete link.dataset.loading; link.removeAttribute('aria-disabled'); }
  });
  region.dataset.ready = 'true';
}
window.srcaInitCrmBoard = initCrmBoard;
initCrmBoard();
