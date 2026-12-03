// "Back to top" button on long pages (user testing, Wednesday). It appears after the visitor has scrolled
// about a screen and a half, returns to the top, and moves keyboard focus to the start of the page content.
(() => {
  const button = document.querySelector('.back-to-top');
  if (!button) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const update = () => { button.hidden = window.scrollY < window.innerHeight * 1.5; };
  button.addEventListener('click', event => {
    event.preventDefault();
    window.scrollTo({ top: 0, behavior: reduce.matches ? 'auto' : 'smooth' });
    const main = document.getElementById('main');
    if (main) { if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1'); main.focus({ preventScroll: true }); }
  });
  window.addEventListener('scroll', update, { passive: true });
  update();
})();
