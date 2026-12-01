(() => {
  const token = window.location.hash.slice(1);
  window.history.replaceState(null, '', '/staff/accept');
  if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
    document.getElementById('invitation-token').value = token;
    document.getElementById('invitation-status').textContent = 'Opening your invitation…';
    document.getElementById('open-invitation').requestSubmit();
  }
})();
