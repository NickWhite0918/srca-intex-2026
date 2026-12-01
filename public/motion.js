/*
 * Scroll storytelling for the content pages (Our work, and later About and Accountability).
 * Every effect is opt-in through a data attribute. This script only measures scroll position and
 * writes progress values (--p, from 0 to 1) and classes; site.css draws the result.
 * Without JavaScript, or with reduced motion, the effects don't run and pages show their finished,
 * static layout (CSS defaults --p to 1 and only applies start states under html.motion).
 *
 *   [data-pin]      Tall wrapper whose first child is a sticky stage. --p runs 0→1 while pinned.
 *   [data-scrub]    Ordinary block. --p runs 0→1 as it moves from data-start (default 0.85) to
 *                   data-end (default 0.5) of the viewport height.
 *   [data-words]    Splits its text into words that light up one by one (use with data-scrub).
 *   [data-play]     Plays --p from 0 to 1 on its own (data-duration ms) the first time it comes into view.
 *   [data-tally]    A number inside a pin, scrub or play block that counts up with that block's progress.
 *   [data-chapters] Nav of #links; each link gets --p for its section and aria-current when active.
 *   [data-appear]   Gets .is-in once, when it first comes into view.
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

  all('[data-words]').forEach(element => {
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

  const pins = all('[data-pin]').map(element => ({ element, stage: element.firstElementChild, counts: tallies(element), p: -1 }));
  const scrubs = all('[data-scrub]').map(element => ({ element, start: Number(element.dataset.start || 0.85), end: Number(element.dataset.end || 0.5), counts: tallies(element), p: -1 }));
  const nav = document.querySelector('[data-chapters]');
  const chapters = nav ? all('a[href^="#"]', nav).map(link => ({ link, section: document.getElementById(link.hash.slice(1)) })).filter(c => c.section) : [];

  function update() {
    ticking = false;
    const height = window.innerHeight;
    pins.forEach(pin => {
      const box = pin.element.getBoundingClientRect();
      if (box.bottom < -height || box.top > height * 2) return;
      const travel = pin.element.offsetHeight - pin.stage.offsetHeight;
      setProgress(pin, travel > 0 ? clamp(-box.top / travel) : 1);
    });
    scrubs.forEach(scrub => {
      const top = scrub.element.getBoundingClientRect().top;
      setProgress(scrub, clamp((scrub.start * height - top) / ((scrub.start - scrub.end) * height)));
    });
    let active = null;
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
    const duration = Number(element.dataset.duration || 1400);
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
  const players = all('[data-play]').map(element => ({ element, counts: tallies(element), p: -1 }));
  const appear = all('[data-appear]');
  if ('IntersectionObserver' in window) {
    // Reset players to their start state now, then play each one once it is a third of the way into view.
    // Players start empty and fill once they are well inside the viewport, so the reader sees it happen.
    // They reset when scrolled fully out of view, so coming back to them plays the fill again.
    players.forEach(item => setProgress(item, 0));
    const playObserver = new IntersectionObserver(entries => entries.forEach(entry => {
      const player = players.find(item => item.element === entry.target);
      // Tall blocks on phones may never be 60% visible, so half a screen of them showing also counts.
      const wellInView = entry.intersectionRatio >= 0.6 || (entry.rootBounds && entry.intersectionRect.height >= entry.rootBounds.height * 0.5);
      if (wellInView && !player.playing) { player.playing = true; play(player); }
      else if (!entry.isIntersecting && player.playing && !player.running) { player.playing = false; setProgress(player, 0); }
    }), { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1], rootMargin: '0px 0px -8% 0px' });
    players.forEach(item => playObserver.observe(item.element));
    const appearObserver = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      appearObserver.unobserve(entry.target);
      entry.target.classList.add('is-in');
    }), { threshold: 0.3 });
    appear.forEach(element => appearObserver.observe(element));
  } else appear.forEach(element => element.classList.add('is-in'));
})();
