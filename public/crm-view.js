// Donor & Partners without full page reloads: switching Table/Board, changing a filter, typing a search, sorting a
// column, paging and My leads/All leads all fetch the new results, swap only the results area, update the address
// bar (Back still works) and re-run the board script. Any problem falls back to a normal page load, so every
// control always works, with or without this file.
(() => {
  const form = document.querySelector('form.compact-filters');
  const results = document.getElementById('crm-results');
  if (!form || !results || !window.fetch || !window.DOMParser) return;
  const base = form.getAttribute('action') || location.pathname;
  const viewOf = url => new URL(url, location.href).searchParams.get('view') === 'board' ? 'board' : 'list';
  let latest = 0;

  // Make the filter form match the address (after sorting, paging, My leads or Back).
  function syncForm(url) {
    const params = new URL(url, location.href).searchParams;
    for (const field of form.elements) {
      if (!field.name || field.type === 'submit') continue;
      const value = params.get(field.name) ?? (field.name === 'view' ? viewOf(url) : field.name === 'archive' ? 'active' : '');
      if (field.type === 'radio' || field.type === 'checkbox') field.checked = field.value === value;
      else if (document.activeElement !== field) field.value = value;
    }
    const mine = params.get('owner') === 'me';
    document.querySelectorAll('.crm-quick-views a').forEach((link, index) => {
      if ((index === 0) === mine) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
  }

  async function show(url, push) {
    const request = ++latest;
    results.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html' } });
      if (!response.ok || response.redirected) throw new Error('fallback');
      // The fetched page is this site's own server-rendered HTML.
      const next = new DOMParser().parseFromString(await response.text(), 'text/html').getElementById('crm-results');
      if (!next) throw new Error('fallback');
      if (request !== latest) return; // a newer filter change already started
      results.replaceChildren(...next.childNodes);
      syncForm(url);
      if (push) history.pushState({ crmView: viewOf(url) }, '', url);
      window.srcaInitCrmBoard?.();
      const total = document.getElementById('crm-total')?.textContent;
      const status = document.getElementById('crm-feedback');
      if (status) status.textContent = `${total ?? 'Updated'} matching ${total === '1' ? 'lead' : 'leads'}.`;
    } catch { if (request === latest) location.assign(url); }
    finally { if (request === latest) results.removeAttribute('aria-busy'); }
  }

  const fromForm = () => {
    const params = new URLSearchParams(new FormData(form));
    params.delete('page');
    for (const [key, value] of [...params]) if (!value) params.delete(key);
    return `${base}?${params}`;
  };

  // Capture phase, so the page-wide "submit on change" handler doesn't reload the page first.
  window.addEventListener('change', event => {
    if (!form.contains(event.target) || event.target.type === 'search') return;
    event.stopImmediatePropagation();
    show(fromForm(), true);
  }, true);
  form.addEventListener('submit', event => { event.preventDefault(); show(fromForm(), true); });
  // Search updates a moment after typing stops.
  let typing;
  form.querySelector('input[type="search"]')?.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => show(fromForm(), true), 350);
  });

  // Column sorting, paging and My leads / All leads.
  document.addEventListener('click', event => {
    const link = event.target.closest('a.sort-link, .compact-pagination a, .crm-quick-views a');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || url.pathname !== base) return;
    event.preventDefault();
    show(url.pathname + url.search, true);
  });
  window.addEventListener('popstate', () => { if (location.pathname === base) show(location.href, false); });
})();
