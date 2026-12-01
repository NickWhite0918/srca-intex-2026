// Home page enhancements. The page works without this file: the donate form submits normally
// and the scroll transitions are pure CSS. This only adds the live button label and count-up numbers.
(function () {
  const form = document.querySelector('#give');
  if (form) {
    const label = form.querySelector('[data-give-label]');
    const other = form.querySelector('input[name="other_amount"]');
    const update = () => {
      const choice = form.querySelector('input[name="amount"]:checked');
      const monthly = form.querySelector('input[name="frequency"]:checked')?.value === 'monthly';
      const isOther = choice?.value === 'other';
      form.classList.toggle('show-other', isOther);
      other.required = isOther;
      const amount = isOther ? Number.parseInt(other.value, 10) : Number(choice?.value);
      label.textContent = Number.isFinite(amount) && amount > 0 ? `Give $${amount.toLocaleString('en-US')}${monthly ? ' monthly' : ''}` : 'Choose an amount';
    };
    form.addEventListener('input', update);
    form.addEventListener('change', event => { if (event.target.value === 'other') other.focus(); });
    update();
  }

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Island map: filter chips and a details panel. Without JavaScript, every marker is a plain link to its page.
  const map = document.querySelector('#where-we-work');
  if (map) {
    const markers = [...map.querySelectorAll('.map-marker')];
    const defaultPanel = map.querySelector('.map-panel-default');
    const detail = map.querySelector('.map-panel-detail');
    const set = (selector, text) => { detail.querySelector(selector).textContent = text; };
    const showAll = () => {
      markers.forEach(m => m.classList.remove('is-selected'));
      detail.hidden = true; defaultPanel.hidden = false;
    };
    const select = marker => {
      markers.forEach(m => m.classList.toggle('is-selected', m === marker));
      const d = marker.dataset;
      const pillarTag = detail.querySelector('.map-detail-pillar');
      pillarTag.textContent = d.pillar === 'hq' ? 'Team base' : `${d.pillarName}${d.demo === 'yes' ? ' · Example project' : ''}`;
      set('.map-detail-name', d.name);
      set('.map-detail-locality', d.locality);
      set('.map-detail-summary', d.summary);
      const stats = detail.querySelector('.map-detail-stats');
      stats.replaceChildren();
      if (d.pillar !== 'hq') {
        for (const [label, value] of [['Approved visits', d.visits], ['People-served reports', d.people]]) {
          const item = document.createElement('div');
          const dt = document.createElement('dt'); dt.textContent = label;
          const dd = document.createElement('dd'); dd.textContent = Number(value).toLocaleString('en-US');
          item.append(dt, dd); stats.append(item);
        }
        if (d.asOf) { const note = document.createElement('p'); note.className = 'muted'; note.style.gridColumn = '1/-1'; note.textContent = `As of ${d.asOf}`; stats.append(note); }
      }
      const link = detail.querySelector('.map-detail-link');
      link.href = d.link; link.textContent = `${d.linkLabel} →`;
      defaultPanel.hidden = true; detail.hidden = false;
      // On narrow screens the panel sits below the map, so bring it into view.
      if (window.matchMedia('(max-width: 900px)').matches) detail.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    };
    markers.forEach(marker => marker.addEventListener('click', event => { event.preventDefault(); select(marker); }));
    map.querySelectorAll('.map-site-list a').forEach(link => link.addEventListener('click', event => {
      const marker = markers.find(m => m.getAttribute('href') === link.getAttribute('href'));
      if (marker) { event.preventDefault(); select(marker); }
    }));
    map.querySelector('.map-close').addEventListener('click', showAll);
    map.addEventListener('keydown', event => { if (event.key === 'Escape') showAll(); });
    map.querySelectorAll('.map-filter').forEach(button => button.addEventListener('click', () => {
      const filter = button.dataset.filter;
      map.querySelectorAll('.map-filter').forEach(b => { const on = b === button; b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); });
      markers.forEach(m => m.classList.toggle('is-dimmed', filter !== 'all' && m.dataset.pillar !== 'hq' && m.dataset.pillar !== filter));
      showAll();
    }));
  }

  // Count headline numbers up from zero the first time they scroll into view.
  if (reduceMotion || !('IntersectionObserver' in window)) return;
  // Splits "600+" into prefix/number/suffix so only the number counts.
  const counter = element => {
    const match = element.textContent.match(/^(\D*)([\d,]+)(.*)$/);
    if (!match) return null;
    const [, prefix, digits, suffix] = match;
    const target = Number(digits.replace(/,/g, ''));
    return eased => { element.textContent = prefix + Math.round(target * eased).toLocaleString('en-US') + suffix; };
  };
  // One clock drives everything passed in, so groups (numbers + sunrise) finish on the same frame.
  const run = (duration, frames) => {
    const start = performance.now();
    const step = now => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      frames.forEach(frame => frame(eased));
      if (progress < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  // At a glance: the sun rises while the numbers count, both reaching their final state together.
  const glance = document.querySelector('.glance');
  const glanceCounters = glance ? [...glance.querySelectorAll('[data-count]')].map(counter).filter(Boolean) : [];
  if (glance) {
    glance.style.setProperty('--rise', '0');
    glanceCounters.forEach(update => update(0));
    const glanceObserver = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      glanceObserver.disconnect();
      run(2200, [...glanceCounters, eased => glance.style.setProperty('--rise', eased.toFixed(4))]);
    }, { threshold: 0.45 });
    glanceObserver.observe(glance);
  }

  // Other headline numbers count up on their own the first time they scroll into view.
  const observer = new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    observer.unobserve(entry.target);
    const update = counter(entry.target);
    if (update) run(1200, [update]);
  }), { threshold: 0.6 });
  document.querySelectorAll('[data-count]').forEach(element => { if (!glance || !glance.contains(element)) observer.observe(element); });
})();
