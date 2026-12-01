// Inquiry form helpers: show only the fields that apply to the chosen type, and check
// "choose at least one" groups before sending. The server repeats every check.
const form = document.querySelector('.inquiry-form');
if (form) {
  const type = form.querySelector('#inquiry-type');
  const conditional = [...form.querySelectorAll('[data-show-for]')];
  const groups = [...form.querySelectorAll('[data-at-least-one]')];

  function updateType() {
    conditional.forEach(field => {
      const applies = field.dataset.showFor.split(' ').includes(type.value);
      field.hidden = !applies;
      const control = field.querySelector('input, select');
      control.required = applies;
      control.disabled = !applies;
    });
  }
  // Contact cards beside the form switch the inquiry type in place, keeping what was typed.
  // Without JavaScript they are ordinary links that reload the form for that type.
  const heading = document.querySelector('#contact-heading');
  const headings = JSON.parse(form.dataset.headings || '{}');
  const defaults = JSON.parse(form.dataset.defaults || '{}');
  const cards = [...document.querySelectorAll('[data-switch-type]')];
  const cardFor = value => ({ funder: 'donor' })[value] || value;
  let previousType = type.value;

  function updateType() {
    conditional.forEach(field => {
      const applies = field.dataset.showFor.split(' ').includes(type.value);
      field.hidden = !applies;
      const control = field.querySelector('input, select');
      control.required = applies;
      control.disabled = !applies;
    });
    if (heading && headings[type.value]) heading.textContent = headings[type.value];
    cards.forEach(card => {
      const current = card.dataset.switchType === cardFor(type.value);
      card.classList.toggle('is-current', current);
      if (current) card.setAttribute('aria-current', 'true'); else card.removeAttribute('aria-current');
      const label = card.querySelector('.contact-switch');
      if (label) label.textContent = current ? 'Selected ✓' : 'Switch to this →';
    });
  }

  // Swap the pre-ticked kind of help only if the person hasn't changed it themselves.
  function swapDefaultSupport(from, to) {
    const ticked = [...form.querySelectorAll('[name=support_types]:checked')].map(box => box.value);
    const untouched = ticked.length === 0 || (ticked.length === 1 && ticked[0] === defaults[cardFor(from)]);
    if (!untouched || !defaults[cardFor(to)]) return;
    form.querySelectorAll('[name=support_types]').forEach(box => { box.checked = box.value === defaults[cardFor(to)]; });
  }

  type.addEventListener('change', () => {
    swapDefaultSupport(previousType, type.value);
    previousType = type.value;
    updateType();
  });
  cards.forEach(card => card.addEventListener('click', event => {
    event.preventDefault();
    if (cardFor(type.value) !== card.dataset.switchType) {
      type.value = card.dataset.switchType;
      type.dispatchEvent(new Event('change'));
    }
    if (window.history.replaceState) window.history.replaceState(null, '', card.getAttribute('href'));
    type.focus({ preventScroll: true });
    // On phones the cards sit below the form, so bring the form back into view.
    if (form.getBoundingClientRect().top < 0) form.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }));
  updateType();

  function checkGroups() {
    groups.forEach(group => {
      const boxes = [...group.querySelectorAll('input[type=checkbox]')];
      boxes[0].setCustomValidity(boxes.some(box => box.checked) ? '' : 'Choose at least one.');
    });
  }
  form.addEventListener('change', checkGroups);
  form.addEventListener('submit', event => {
    checkGroups();
    if (!form.checkValidity()) {
      event.preventDefault();
      form.reportValidity();
    }
  });

  const summary = document.querySelector('#error-summary');
  if (summary) summary.focus();
}
