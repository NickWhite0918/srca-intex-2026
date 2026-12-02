(() => {
  document.addEventListener('change', event => {
    if (event.target.matches('[data-auto-submit]')) event.target.form?.requestSubmit();
  });
  for (const button of document.querySelectorAll('[data-dialog-open]')) button.addEventListener('click', () => document.getElementById(button.dataset.dialogOpen)?.showModal());
  for (const button of document.querySelectorAll('[data-dialog-close]')) button.addEventListener('click', () => button.closest('dialog')?.close());
  for (const dialog of document.querySelectorAll('dialog[data-start-open]')) { dialog.removeAttribute('open'); dialog.showModal(); }
})();
