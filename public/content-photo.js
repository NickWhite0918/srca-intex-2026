// Page photo editor on /admin/content (photo items).
// - Adjust: click the original to choose what stays in view, and zoom with the slider. A frame on the original
//   and a live preview show the result. The server does the real crop with the same math (src/site-photos.js).
// - Upload: choosing a new file previews it here first; saving sends the image itself to the upload URL, with
//   the description, focus, zoom and version in the query and the CSRF token in a header.
// Without a new file, the form submits normally and the server re-crops the current original.
(function () {
  const form = document.querySelector('form[data-photo-upload]');
  if (!form) return;
  const status = form.querySelector('[data-photo-status]');
  const adjust = form.querySelector('[data-photo-adjust]');
  const original = adjust.querySelector('[data-photo-original]');
  const preview = adjust.querySelector('[data-photo-preview]');
  const frame = adjust.querySelector('.photo-adjust-frame');
  const dot = adjust.querySelector('.photo-adjust-dot');
  const zoom = adjust.querySelector('[data-photo-zoom]');
  const focusX = adjust.querySelector('[data-photo-focus-x]');
  const focusY = adjust.querySelector('[data-photo-focus-y]');
  const slotWidth = Number(adjust.dataset.width), slotHeight = Number(adjust.dataset.height);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  // Same as cropBox in src/site-photos.js, in the original's own pixels.
  function cropBox(W, H) {
    const ratio = slotWidth / slotHeight;
    let width = W, height = W / ratio;
    if (height > H) { height = H; width = H * ratio; }
    width /= Number(zoom.value); height /= Number(zoom.value);
    const left = clamp(Number(focusX.value) / 100 * W - width / 2, 0, W - width);
    const top = clamp(Number(focusY.value) / 100 * H - height / 2, 0, H - height);
    return { left, top, width, height };
  }

  function draw() {
    const W = original.naturalWidth, H = original.naturalHeight;
    if (!W || !H) return;
    const box = cropBox(W, H);
    const shown = original.clientWidth / W;
    Object.assign(frame.style, { left: `${box.left * shown}px`, top: `${box.top * shown}px`, width: `${box.width * shown}px`, height: `${box.height * shown}px` });
    Object.assign(dot.style, { left: `${Number(focusX.value) / 100 * original.clientWidth}px`, top: `${Number(focusY.value) / 100 * original.clientHeight}px` });
    const scale = preview.parentElement.clientWidth / box.width;
    Object.assign(preview.style, { width: `${W * scale}px`, height: `${H * scale}px`, left: `${-box.left * scale}px`, top: `${-box.top * scale}px` });
    zoom.setAttribute('aria-valuetext', `${Math.round(Number(zoom.value) * 100)}%`);
  }

  original.addEventListener('click', event => {
    const rect = original.getBoundingClientRect();
    focusX.value = Math.round(clamp((event.clientX - rect.left) / rect.width * 100, 0, 100));
    focusY.value = Math.round(clamp((event.clientY - rect.top) / rect.height * 100, 0, 100));
    draw();
  });
  zoom.addEventListener('input', draw);
  adjust.querySelector('[data-photo-reset]').addEventListener('click', () => { focusX.value = 50; focusY.value = 50; zoom.value = 1; draw(); });
  original.addEventListener('load', draw);
  window.addEventListener('resize', draw);
  if (original.complete) draw();

  // A newly chosen file is previewed in the adjuster before it's uploaded.
  form.elements.photo.addEventListener('change', () => {
    const file = form.elements.photo.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    original.src = url; preview.src = url;
    focusX.value = 50; focusY.value = 50; zoom.value = 1;
  });

  form.addEventListener('submit', async event => {
    const file = form.elements.photo?.files?.[0];
    if (!file) return;
    event.preventDefault();
    const show = message => { status.hidden = false; status.textContent = message; };
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return show('Choose a JPEG, PNG or WebP photo.');
    if (file.size > 12 * 1024 * 1024) return show('That photo is larger than 12 MB. Choose a smaller one.');
    const params = new URLSearchParams({ alt: form.elements.alt.value, version: form.elements.version.value, change_note: form.elements.change_note.value, focus_x: focusX.value, focus_y: focusY.value, zoom: zoom.value });
    if (event.submitter?.name === 'publish_now') params.set('publish_now', 'yes');
    form.querySelectorAll('button').forEach(button => { button.disabled = true; });
    show('Uploading…');
    try {
      const url = form.dataset.photoUpload;
      const response = await fetch(`${url}${url.includes('?') ? '&' : '?'}${params}`, { method: 'POST', body: file, headers: { 'content-type': file.type, 'x-csrf-token': form.elements._csrf.value }, credentials: 'same-origin' });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.redirect) { window.location.assign(result.redirect); return; }
      show(result.error || 'We couldn’t upload the photo. Please try again.');
    } catch {
      show('The upload didn’t finish. Check your connection and try again.');
    }
    form.querySelectorAll('button').forEach(button => { button.disabled = false; });
  });
})();
