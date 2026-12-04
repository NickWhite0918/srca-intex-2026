/*
 * Scroll storytelling for the content pages (Our work, and later About and Accountability).
 * Every effect is opt-in through a data attribute. This script only measures scroll position and
 * writes progress values (--p, from 0 to 1) and classes; site.css draws the result.
 * Without JavaScript, or with reduced motion, the effects don't run and pages show their finished,
 * static layout (CSS defaults --p to 1 and only applies start states under html.motion).
 *
 * Nothing is tied to scrolling: every animation plays on its own (over data-duration ms) once it comes into view,
 * so people who already know a page can scroll straight past without waiting on it.
 *   [data-pin]      A story scene (its first child is the stage). Plays --p from 0 to 1 (default 2200 ms).
 *   [data-scrub]    Plays --p from 0 to 1 (default 1800 ms); used for text that lights up word by word.
 *   [data-words]    Splits its text into words that light up one by one (use with data-scrub).
 *   [data-play]     Plays --p from 0 to 1 on its own (data-duration ms, default 1400).
 *   [data-after-scroll] On a pin or player: waits for the visitor's first scroll on the page before playing.
 *   [data-tally]    A number inside a pin, scrub or play block that counts up with that block's progress.
 *   [data-chapters] Nav of #links; each link gets --p for its section and aria-current when active.
 *   [data-appear]   Gets .is-in once, when it first comes into view (so do the Home page's .reveal sections).
 *   [data-static]   Itself and everything inside show finished, with no animation (the Our work chapter photos).
 *   [data-compare]  Before/after photo pair; its [data-compare-range] slider moves the divider.
 */
(() => {
  const all = (selector, scope = document) => [...scope.querySelectorAll(selector)];
  const clamp = value => Math.min(1, Math.max(0, value));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Before/after comparison: the range input sets where the "before" photo is cut off.
  all('[data-compare]').forEach(compare => {
    const range = compare.querySelector('[data-compare-range]');
    if (!range) return;
    const sync = () => compare.style.setProperty('--split', `${range.value}%`);
    range.addEventListener('input', sync);
    sync();
  });

  if (reduceMotion) return;
  document.documentElement.classList.add('motion');

  const still = element => element.closest('[data-static],.give-card,.ac-results,.ac-ledger,.ow-ring,.ow-gap') || element.matches('[data-scrub]') || element.querySelector('[data-tally],form.give-card');
  all('[data-words]').filter(element => !still(element)).forEach(element => {
    const words = element.textContent.trim().split(/\s+/);
    const readable = document.createElement('span');
    readable.className = 'visually-hidden';
    readable.textContent = words.join(' ');
    element.textContent = '';
    element.append(readable);
    element.style.setProperty('--n', words.length);
    words.forEach((word, index) => {
      const span = document.createElement('span');
      span.className = 'w';
      span.setAttribute('aria-hidden', 'true');
      span.style.setProperty('--i', index);
      span.textContent = word;
      element.append(span, ' ');
    });
  });

  const tallies = scope => all('[data-tally]', scope).map(element => {
    const match = element.textContent.trim().match(/^([^\d]*)([\d,]+)(.*)$/);
    return match && { element, prefix: match[1], to: Number(match[2].replace(/,/g, '')), suffix: match[3] };
  }).filter(Boolean);

  function setProgress(item, p) {
    if (Math.abs(item.p - p) < 0.0005 && p !== 0 && p !== 1) return;
    item.p = p;
    item.element.style.setProperty('--p', p.toFixed(4));
    item.counts.forEach(c => { c.element.textContent = c.prefix + Math.round(c.to * p).toLocaleString('en-US') + c.suffix; });
  }

  const nav = document.querySelector('[data-chapters]');
  const chapters = nav ? all('a[href^="#"]', nav).map(link => ({ link, section: document.getElementById(link.hash.slice(1)) })).filter(c => c.section) : [];

  // The chapter nav still follows the reader's place on the page; that is navigation, not an animation.
  function update() {
    ticking = false;
    const height = window.innerHeight;
    let active = null;
    // On Our work the bar is a set of tabs (public/work-tabs.js), which marks the open tab itself.
    if (nav && 'tabs' in nav.dataset) {
      chapters.forEach(chapter => {
        const box = chapter.section.getBoundingClientRect();
        chapter.link.style.setProperty('--p', chapter.section.hidden ? '0' : clamp((height * 0.5 - box.top) / box.height).toFixed(3));
      });
      return;
    }
    chapters.forEach(chapter => {
      const box = chapter.section.getBoundingClientRect();
      chapter.link.style.setProperty('--p', clamp((height * 0.5 - box.top) / box.height).toFixed(3));
      if (box.top <= height * 0.5 && box.bottom > height * 0.5) active = chapter;
    });
    chapters.forEach(chapter => {
      if (chapter === active) chapter.link.setAttribute('aria-current', 'true');
      else chapter.link.removeAttribute('aria-current');
    });
  }

  let ticking = false;
  const requestUpdate = () => { if (!ticking) { ticking = true; window.requestAnimationFrame(update); } };
  window.addEventListener('scroll', requestUpdate, { passive: true });
  window.addEventListener('resize', requestUpdate);
  update();

  const easeOut = t => 1 - Math.pow(1 - t, 3);
  function play(item) {
    const { element } = item;
    const duration = Number(element.dataset.duration || ('pin' in element.dataset ? 2200 : 'scrub' in element.dataset ? 1800 : 1400));
    const started = performance.now();
    item.running = true;
    const frame = now => {
      const t = clamp((now - started) / duration);
      setProgress(item, easeOut(t));
      if (t < 1) window.requestAnimationFrame(frame);
      else item.running = false;
    };
    setProgress(item, 0);
    window.requestAnimationFrame(frame);
  }

  // Read each player's target numbers once, before resetting them to zero.
  // [data-static] and anything inside it (the Our work chapter photos) shows its finished state at once, with no animation.
  const allPlayers = all('[data-play],[data-pin],[data-scrub]').map(element => ({ element, counts: tallies(element), p: -1 }));
  allPlayers.filter(item => still(item.element)).forEach(item => setProgress(item, 1));
  const players = allPlayers.filter(item => !still(item.element));
  const allAppear = all('[data-appear],.reveal,.pillar-panel-copy,.pillar-panel-media');
  allAppear.filter(still).forEach(element => element.classList.add('is-in'));
  const appear = allAppear.filter(element => !still(element));
  if ('IntersectionObserver' in window) {
    // Reset players to their start state now, then play each one once it is well inside the viewport, so the reader
    // sees it happen. Each plays once per visit and then stays finished, so scrolling back never makes anyone wait.
    players.forEach(item => setProgress(item, 0));
    // Scenes marked data-after-scroll wait (in their start state) until the visitor first scrolls, then play if in view.
    let scrolled = window.scrollY > 0;
    const firstScroll = () => {
      if (scrolled) return;
      scrolled = true;
      players.filter(item => item.waiting && !item.playing).forEach(item => { item.waiting = false; item.playing = true; playObserver.unobserve(item.element); play(item); });
    };
    ['scroll', 'wheel', 'touchmove'].forEach(type => window.addEventListener(type, firstScroll, { passive: true, once: true }));
    window.addEventListener('keydown', event => { if (['ArrowDown', 'PageDown', ' ', 'End'].includes(event.key)) firstScroll(); });
    const playObserver = new IntersectionObserver(entries => entries.forEach(entry => {
      const player = players.find(item => item.element === entry.target);
      // Tall blocks on phones may never be 60% visible, so half a screen of them showing also counts.
      const wellInView = entry.intersectionRatio >= 0.6 || (entry.rootBounds && entry.intersectionRect.height >= entry.rootBounds.height * 0.5);
      if (!wellInView || player.playing) return;
      if ('afterScroll' in player.element.dataset && !scrolled) { player.waiting = true; return; }
      player.playing = true; playObserver.unobserve(player.element); play(player);
    }), { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1], rootMargin: '0px 0px -8% 0px' });
    players.forEach(item => playObserver.observe(item.element));
    const appearObserver = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      appearObserver.unobserve(entry.target);
      entry.target.classList.add('is-in');
    }), { threshold: 0, rootMargin: '0px 0px -12% 0px' });
    appear.forEach(element => appearObserver.observe(element));
  } else { appear.forEach(element => element.classList.add('is-in')); players.forEach(item => setProgress(item, 1)); }
})();
