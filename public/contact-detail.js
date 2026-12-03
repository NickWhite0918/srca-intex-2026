document.querySelectorAll('[data-confirm-archive]').forEach(form => {
  form.addEventListener('submit', event => {
    if (!window.confirm('Are you sure you want to archive this contact? Its history will be kept.')) event.preventDefault();
  });
});
document.querySelectorAll('[data-open-contact-panel]').forEach(button => {
  button.addEventListener('click', () => {
    const panel = document.getElementById(button.dataset.openContactPanel);
    if (!panel) return;
    panel.open = true;
    panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    panel.querySelector('input:not([type=hidden]),textarea,select')?.focus({ preventScroll: true });
  });
});
