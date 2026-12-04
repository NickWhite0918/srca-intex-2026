// Island map (views/partials/island-map.ejs): filter chips and a details panel.
// Without JavaScript, every marker and list item is a plain link to its project page.
(function () {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('[data-island-map]').forEach(map => {
    const markers = [...map.querySelectorAll('.map-marker')];
    const listItems = [...map.querySelectorAll('.map-site-list li:not([data-map-empty])')];
    const empty = map.querySelector('[data-map-empty]');
    const status = map.querySelector('[data-map-status]');
    const defaultPanel = map.querySelector('.map-panel-default');
    const detail = map.querySelector('.map-panel-detail');
    const photo = detail.querySelector('.map-detail-photo');
    const filters = { pillar: 'all', kind: 'all' };
    const set = (selector, text) => { detail.querySelector(selector).textContent = text; };

    const showAll = () => {
      markers.forEach(m => m.classList.remove('is-selected'));
      detail.hidden = true; defaultPanel.hidden = false;
    };
    const select = marker => {
      markers.forEach(m => m.classList.toggle('is-selected', m === marker));
      const d = marker.dataset;
      const kindLabel = d.kind === 'business' ? 'Business' : 'Project';
      detail.querySelector('.map-detail-pillar').textContent = d.pillar === 'hq' ? 'Team base' : `${kindLabel} · ${d.pillarName}${d.planned === 'yes' ? ' · Planned pilot' : d.demo === 'yes' ? ' · Example' : ''}`;
      set('.map-detail-name', d.name);
      set('.map-detail-locality', d.locality);
      set('.map-detail-summary', d.summary);
      if (d.photo) { photo.src = d.photo; photo.alt = d.photoAlt || ''; photo.hidden = false; } else { photo.hidden = true; photo.removeAttribute('src'); }
      const stats = detail.querySelector('.map-detail-stats');
      stats.replaceChildren();
      if (d.exampleOnly === 'yes') {
        const note = document.createElement('p'); note.className = 'muted map-detail-asof';
        note.textContent = d.planned === 'yes' ? 'Planned pilot: SRCA is preparing this business. No results yet.' : 'Example: shows the kind of work SRCA does here. No approved results yet.'; stats.append(note);
      } else if (d.pillar !== 'hq') {
        for (const [label, value] of [['Approved visits', d.visits], ['People-served reports', d.people]]) {
          const item = document.createElement('div');
          const dt = document.createElement('dt'); dt.textContent = label;
          const dd = document.createElement('dd'); dd.textContent = Number(value).toLocaleString('en-US');
          item.append(dt, dd); stats.append(item);
        }
        if (d.asOf) { const note = document.createElement('p'); note.className = 'muted map-detail-asof'; note.textContent = `As of ${d.asOf}`; stats.append(note); }
      }
      const link = detail.querySelector('.map-detail-link');
      link.href = d.link; link.textContent = `${d.linkLabel} →`;
      defaultPanel.hidden = true; detail.hidden = false;
      // On narrow screens the panel sits below the map, so bring it into view.
      if (window.matchMedia('(max-width: 900px)').matches) detail.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    };
    const applyFilters = () => {
      const matches = item => item.dataset.pillar === 'hq' || ((filters.pillar === 'all' || item.dataset.pillar === filters.pillar) && (filters.kind === 'all' || item.dataset.kind === filters.kind));
      markers.forEach(m => m.classList.toggle('is-dimmed', !matches(m)));
      listItems.forEach(li => { li.hidden = !matches(li); });
      // Say what the filters are showing, and offer a way back when nothing matches.
      const shown = listItems.filter(li => !li.hidden).length, filtered = filters.pillar !== 'all' || filters.kind !== 'all';
      if (empty) empty.hidden = shown > 0 || !listItems.length;
      if (status) {
        status.hidden = !filtered;
        status.textContent = filtered ? `Showing ${shown} of ${listItems.length} ${listItems.length === 1 ? 'site' : 'sites'}.` : '';
      }
      showAll();
    };
    const setFilter = (group, value) => {
      filters[group] = value;
      const attribute = group === 'pillar' ? 'data-filter' : 'data-kind';
      map.querySelectorAll(`.map-filter[${attribute}]`).forEach(b => { const on = b.getAttribute(attribute) === value; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); });
    };
    map.querySelector('[data-map-reset]')?.addEventListener('click', () => { setFilter('pillar', 'all'); setFilter('kind', 'all'); applyFilters(); });

    markers.forEach(marker => marker.addEventListener('click', event => { event.preventDefault(); select(marker); }));
    map.querySelectorAll('.map-site-list a').forEach(link => link.addEventListener('click', event => {
      const marker = markers.find(m => m.getAttribute('href') === link.getAttribute('href'));
      if (marker) { event.preventDefault(); select(marker); }
    }));
    map.querySelector('.map-close').addEventListener('click', showAll);
    map.addEventListener('keydown', event => { if (event.key === 'Escape') showAll(); });
    map.querySelectorAll('.map-filter').forEach(button => button.addEventListener('click', () => {
      const group = button.dataset.filter !== undefined ? 'pillar' : 'kind';
      setFilter(group, button.dataset.filter ?? button.dataset.kind);
      applyFilters();
    }));
  });
})();
