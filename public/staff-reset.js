// Opens a password reset link: the secret code is after # so it never reaches server logs or Referer headers.
(() => {
  const token = window.location.hash.slice(1);
  window.history.replaceState(null, '', '/staff/reset');
  if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
    document.getElementById('reset-token').value = token;
    document.getElementById('reset-status').textContent = 'Opening your reset link…';
    document.getElementById('open-reset').requestSubmit();
  }
})();
