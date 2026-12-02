// Runs inside the edit-mode side panel. After a save, tells the page that opened it, so the page can reload to
// show the published change, or a preview of the new draft.
(function () {
  const status = document.querySelector('[data-embed-status]');
  if (!status || window.parent === window) return;
  window.parent.postMessage({ type: 'srca-content', status: status.dataset.embedStatus, previewId: status.dataset.previewId }, window.location.origin);
})();
