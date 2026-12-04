// Board / List switch on Donor & Partners without reloading the whole page: fetch the new view, swap only the
// results area, update the address bar (Back still works), and re-run the board script. Any problem falls back
// to a normal page load, so the switch always works.
(() => {
  const form = document.querySelector('form.compact-filters');
  const results = document.getElementById('crm-results');
  if (!form || !results || !window.fetch || !window.DOMParser) return;
  const viewOf = url => new URL(url, location.href).searchParams.get('view') === 'board' ? 'board' : 'list';
  async function show(url, push) {
    results.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html' } });
      if (!response.ok || response.redirected) throw new Error('fallback');
      // The fetched page is this site's own server-rendered HTML.
      const next = new DOMParser().parseFromString(await response.text(), 'text/html').getElementById('crm-results');
      if (!next) throw new Error('fallback');
      results.replaceChildren(...next.childNodes);
      const view = viewOf(url);
      form.querySelectorAll('input[name="view"]').forEach(radio => { radio.checked = radio.value === view; });
      if (push) history.pushState({ crmView: view }, '', url);
      window.srcaInitCrmBoard?.();
      const status = document.getElementById('crm-feedback');
      if (status) status.textContent = view === 'list' ? 'Showing the list view.' : 'Showing the board view.';
    } catch { location.assign(url); }
    finally { results.removeAttribute('aria-busy'); }
  }
  // Capture phase, so the page-wide "submit on change" handler doesn't reload the page first.
  window.addEventListener('change', event => {
    if (!event.target.matches('.view-switch input[name="view"]')) return;
    event.stopImmediatePropagation();
    const params = new URLSearchParams(new FormData(form));
    params.delete('page');
    show(`${form.getAttribute('action') || location.pathname}?${params}`, true);
  }, true);
  window.addEventListener('popstate', () => { if (location.pathname === '/admin/contacts') show(location.href, false); });
})();
