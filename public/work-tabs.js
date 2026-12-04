// Our work (views/work.ejs): the 01 / 02 / 03 bar works as tabs, so only one focus area shows at a time and
// visitors switch between them without scrolling past the others. A #education, #basic-needs or #job-creation
// link opens that tab. Without this file every chapter is shown in order and the bar links jump down the page.
(() => {
  const nav = document.querySelector('[data-chapters]');
  if (!nav) return;
  const tabs = [...nav.querySelectorAll('a[href^="#"]')]
    .map(link => ({ link, panel: document.getElementById(link.hash.slice(1)) }))
    .filter(tab => tab.panel);
  if (tabs.length < 2) return;
  nav.dataset.tabs = '';
  const top = nav.parentElement;
  const find = hash => tabs.find(tab => tab.link.hash === hash);

  function show(tab, { scroll = false, focus = false } = {}) {
    tabs.forEach(other => {
      const on = other === tab;
      other.panel.hidden = !on;
      if (on) other.link.setAttribute('aria-current', 'true'); else other.link.removeAttribute('aria-current');
    });
    // Bring the start of the chosen focus area into view only when the visitor is further down the page.
    if (scroll && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start' });
    if (focus) {
      const heading = tab.panel.querySelector('h2');
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    }
    window.dispatchEvent(new Event('scroll'));
  }

  tabs.forEach(tab => tab.link.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.replaceState(null, '', tab.link.hash);
    show(tab, { scroll: true });
  }));
  // "Next focus area" links at the end of each chapter, and links from elsewhere on the page.
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-next-chapter]');
    const tab = link && find(link.hash);
    if (!tab || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.replaceState(null, '', link.hash);
    show(tab, { scroll: true, focus: true });
  });
  window.addEventListener('hashchange', () => { const tab = find(location.hash); if (tab) show(tab, { scroll: true }); });

  const start = find(location.hash);
  show(start || tabs[0]);
  if (start) top.scrollIntoView({ block: 'start' });
})();
