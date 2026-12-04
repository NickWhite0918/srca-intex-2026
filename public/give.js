// Give box (views/partials/give-box.ejs): shows the chosen amount on the button and reveals "Other amount".
// The form works without this file.
document.querySelectorAll('form.give-card').forEach(form => {
  const label = form.querySelector('[data-give-label]');
  const other = form.querySelector('input[name="other_amount"]');
  if (!label || !other) return;
  const update = () => {
    const choice = form.querySelector('input[name="amount"]:checked');
    // Home and Get involved have a one-time/monthly switch; a box with a fixed frequency uses a hidden input.
    const monthly = (form.querySelector('input[name="frequency"]:checked') || form.querySelector('input[name="frequency"][type="hidden"]'))?.value === 'monthly';
    const isOther = choice?.value === 'other';
    form.classList.toggle('show-other', isOther);
    other.required = isOther;
    const amount = isOther ? Number.parseInt(other.value, 10) : Number(choice?.value);
    const valid = Number.isFinite(amount) && amount > 0;
    label.textContent = form.method.toLowerCase() === 'get' ? 'Discuss funding' : valid ? `Donate ${amount.toLocaleString('en-US')}${monthly ? ' monthly' : ''}` : 'Choose an amount';
    // Get involved also shows "Your donation: $50 once · Greatest need" (views/partials/give-choose.ejs).
    const summary = form.querySelector('[data-give-summary]');
    if (summary) {
      const focus = form.querySelector('input[data-focus-name]:checked')?.dataset.focusName || '';
      const strong = document.createElement('strong');
      strong.textContent = valid ? `$${amount.toLocaleString('en-US')} ${monthly ? 'monthly' : 'once'}` : 'choose an amount';
      summary.replaceChildren('Your donation: ', strong, focus ? ` · ${focus}` : '');
    }
  };
  form.addEventListener('input', update);
  // Get involved: choosing a focus card with a known cost (data-cost) fills in that amount as a one-time gift,
  // using a preset button when one matches and "Other" otherwise. The visitor can still change it.
  const fillCost = cost => {
    const once = form.querySelector('input[name="frequency"][value="once"]');
    if (once && once.type === 'radio') once.checked = true;
    const preset = form.querySelector(`input[name="amount"][value="${cost}"]`);
    if (preset) { preset.checked = true; other.value = ''; return; }
    const otherChoice = form.querySelector('input[name="amount"][value="other"]');
    if (!otherChoice) return;
    otherChoice.checked = true;
    other.value = String(cost);
  };
  // A card without a cost puts back the starting amount only if the current one was filled in from a card.
  let filled = false;
  const startAmount = form.querySelector('input[name="amount"]:checked')?.value;
  form.addEventListener('change', event => {
    if (event.target.matches('input[data-focus-name]')) {
      const cost = Number.parseInt(event.target.dataset.cost, 10);
      if (cost > 0) { fillCost(cost); filled = true; }
      else if (filled && startAmount) { fillCost(Number(startAmount)); filled = false; }
      update();
      return;
    }
    if (event.target.name === 'amount' || event.target === other) filled = false;
    if (event.target.name === 'amount' && event.target.value !== 'other') other.value = '';
    if (event.target.value === 'other') other.focus();
  });
  update();
});
