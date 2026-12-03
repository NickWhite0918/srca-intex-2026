// Copy buttons for private links on Manage staff (invitations and password resets).
for (const [button, field, label] of [
  ['copy-invitation', 'staff-invite-link', 'Invitation'],
  ['copy-reset', 'staff-reset-link', 'Password reset'],
]) {
  document.getElementById(button)?.addEventListener('click', async () => {
    const input = document.getElementById(field),
      status = document.getElementById(button + '-status') || document.getElementById('copy-status');
    try {
      await navigator.clipboard.writeText(input.value);
      status.textContent = `${label} link copied. Send it privately to that person.`;
    } catch {
      input.focus();
      input.select();
      status.textContent = `Select and copy the ${label.toLowerCase()} link above.`;
    }
  });
}

const invitationDraft = document.querySelector('[data-open-draft]');
if (invitationDraft) location.href = invitationDraft.href;
