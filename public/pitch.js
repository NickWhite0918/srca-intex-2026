// Pitch form helpers: needs a phone or an email, and moves focus to the error summary after a failed send.
// The server repeats every check.
const form = document.querySelector('.pitch-form');
if (form) {
  const phone = form.querySelector('[name=phone]');
  const email = form.querySelector('[name=email]');
  const checkContact = () => phone.setCustomValidity(phone.value.trim() || email.value.trim() ? '' : 'Give us a phone number or an email so we can reach you.');
  form.addEventListener('input', checkContact);
  form.addEventListener('submit', event => {
    checkContact();
    if (!form.checkValidity()) { event.preventDefault(); form.reportValidity(); }
  });
  const summary = document.querySelector('#error-summary');
  if (summary) summary.focus();
}
