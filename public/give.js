// Give box (views/partials/give-box.ejs): shows the chosen amount on the button and reveals "Other amount".
// The form works without this file.
document.querySelectorAll('form.give-card').forEach(form => {
  const label = form.querySelector('[data-give-label]');
  const other = form.querySelector('input[name="other_amount"]');
  if (!label || !other) return;
  const update = () => {
    const choice = form.querySelector('input[name="amount"]:checked');
    // The Home box has a one-time/monthly switch; the Get involved boxes each have a fixed (hidden) frequency.
    const monthly = (form.querySelector('input[name="frequency"]:checked') || form.querySelector('input[name="frequency"][type="hidden"]'))?.value === 'monthly';
    const isOther = choice?.value === 'other';
    form.classList.toggle('show-other', isOther);
    other.required = isOther;
    const amount = isOther ? Number.parseInt(other.value, 10) : Number(choice?.value);
    label.textContent = Number.isFinite(amount) && amount > 0 ? `Give $${amount.toLocaleString('en-US')}${monthly ? ' monthly' : ''}` : 'Choose an amount';
  };
  form.addEventListener('input', update);
  form.addEventListener('change', event => { if (event.target.value === 'other') other.focus(); });
  update();
});
