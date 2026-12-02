(() => {
  const composer = document.querySelector('#draft-composer');
  if (!composer) return;
  const email = document.querySelector('#open-email-draft'), sms = document.querySelector('#open-sms-draft');
  const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function update() {
    if (email) email.href = `mailto:${encodeURIComponent(composer.dataset.email)}?subject=${encodeURIComponent(document.querySelector('#draft-subject').value.replace(/[\r\n]/g, ' '))}&body=${encodeURIComponent(document.querySelector('#draft-email').value)}`;
    if (sms) sms.href = `sms:${composer.dataset.phone}${iOS ? '&' : '?'}body=${encodeURIComponent(document.querySelector('#draft-sms').value)}`;
  }
  composer.addEventListener('input', update);
  for (const button of [email, sms].filter(Boolean)) button.addEventListener('click', () => {
    update(); document.querySelector('#draft-feedback').textContent = 'Opening a draft in your app. Review the recipient and sender, then send it there. This website cannot confirm whether it was sent.';
  });
  update();
})();
