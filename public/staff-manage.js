document.getElementById('copy-invitation')?.addEventListener('click', async () => {
  const input = document.getElementById('staff-invite-link'), status = document.getElementById('copy-status');
  try { await navigator.clipboard.writeText(input.value); status.textContent = 'Invitation link copied. Send it privately to the invited person.'; }
  catch { input.focus(); input.select(); status.textContent = 'Select and copy the invitation link above.'; }
});
