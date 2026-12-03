// Registered wording only. Dynamic business records retain their own forms and permissions.
(() => {
  const controls = document.querySelector('.edit-mode-banner[data-inline-controls]');
  if (!controls) return;
  const bar = document.querySelector('.inline-editor-bar'),
    status = bar.querySelector('[data-inline-status]'),
    description = bar.querySelector('[data-inline-description]'),
    browseButton = controls.querySelector('[data-inline-browse]');
  let active = null,
    busy = false,
    browse = false,
    loading = 0;
  try {
    browse = sessionStorage.getItem('srca:inline-browse') === 'yes';
  } catch {}
  const showMode = () => {
    document.body.classList.toggle('inline-browsing', browse);
    browseButton.setAttribute('aria-pressed', String(browse));
    browseButton.textContent = browse ? 'Click to edit wording' : 'Browse / use forms';
  };
  showMode();
  const tell = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
  };
  const text = (node) => node.innerText.replace(/\r\n/g, '\n'),
    dirty = () => active && text(active.node).trim() !== String(active.data.value).trim();
  const ready = (value) => {
    busy = value;
    for (const button of bar.querySelectorAll('button')) button.disabled = value;
  };
  const finishNode = (node) => {
    node.contentEditable = 'false';
    if (node.parentElement.closest('a,button')) {
      node.removeAttribute('role');
      node.tabIndex = -1;
    } else {
      node.setAttribute('role', 'button');
      node.tabIndex = 0;
    }
    node.removeAttribute('aria-multiline');
    node.classList.remove('inline-copy-active');
  };
  const selectionChanged = () => document.dispatchEvent(new Event('srca:inline-selection'));
  const restore = () => {
    loading++;
    if (active) {
      active.node.textContent = active.original;
      finishNode(active.node);
    }
    active = null;
    bar.hidden = true;
    selectionChanged();
  };
  const leave = () => {
    if (dirty() && !window.confirm('Discard this unsaved text change?')) return false;
    restore();
    return true;
  };
  async function api(url, options = {}) {
    let response;
    try {
      response = await fetch(url, {
        ...options,
        headers: { Accept: 'application/json', ...options.headers },
      });
    } catch {
      throw Error('Could not connect. Your unsaved text is still here; check your connection and try again.');
    }
    const data = await response.json().catch(() => null);
    if (!data || response.redirected)
      throw Object.assign(Error('Sign in again, then reopen the wording. Your unsaved text is still here.'), {
        status: 401,
      });
    if (!response.ok)
      throw Object.assign(
        Error(data?.error || 'Could not save. Your text is still here; check your connection and try again.'),
        { status: response.status },
      );
    return data;
  }
  async function open(node) {
    if (busy || active?.node === node || !leave()) return;
    const request = ++loading;
    bar.hidden = false;
    tell('Loading the latest draft…');
    description.textContent = 'Edit wording';
    ready(true);
    try {
      const data = await api(
        '/api/content/inline?' +
          new URLSearchParams({ target: node.dataset.inlineTarget, field: node.dataset.inlineField }),
      );
      if (request !== loading) return;
      active = { node, data, original: node.textContent };
      node.textContent = data.value;
      node.contentEditable = 'plaintext-only';
      node.setAttribute('role', 'textbox');
      node.setAttribute('aria-multiline', String(data.multiline));
      node.classList.add('inline-copy-active');
      selectionChanged();
      description.textContent = (data.shared ? 'Shared wording · ' : '') + data.max + ' characters maximum';
      bar.querySelector('[data-inline-review]').href = data.reviewUrl;
      tell(
        data.draft
          ? 'Editing the latest draft. Visitors still see the published version.'
          : 'Type here. Ctrl+Enter saves; Escape cancels.',
      );
      node.focus();
      const range = document.createRange();
      range.selectNodeContents(node);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      requestAnimationFrame(() => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
    } catch (error) {
      tell(error.message, true);
    } finally {
      ready(false);
    }
  }
  async function save(publish = false) {
    if (!active || busy) return;
    const value = text(active.node);
    if (value.length > active.data.max) {
      tell('Use at most ' + active.data.max + ' characters. Your text has ' + value.length + '.', true);
      return;
    }
    ready(true);
    tell(publish ? 'Publishing…' : 'Saving draft…');
    try {
      const data = await api('/api/content/inline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': controls.dataset.csrf },
        body: JSON.stringify({
          target: active.data.target,
          field: active.data.field,
          version: active.data.version,
          value,
          publish,
        }),
      });
      for (const node of document.querySelectorAll('[data-inline-target]'))
        if (
          node.dataset.inlineTarget === active.data.target &&
          node.dataset.inlineField === active.data.field
        )
          node.textContent = data.value;
      finishNode(active.node);
      active = null;
      const url = new URL(location.href);
      if (publish) url.searchParams.delete('preview');
      else url.searchParams.set('preview', data.previewId);
      history.replaceState(null, '', url);
      selectionChanged();
      bar.querySelector('[data-inline-review]').href = data.reviewUrl;
      description.textContent = '';
      tell(
        publish
          ? 'Published. This wording is now live.'
          : 'Draft saved. Visitors still see the published version. Open the draft to send it for review.',
      );
    } catch (error) {
      tell(
        error.status === 409
          ? 'Someone changed this text. Your unsaved text is still here. Copy it, then cancel and reopen the wording to review the latest draft.'
          : error.message,
        true,
      );
    } finally {
      ready(false);
    }
  }
  bar.querySelector('[data-inline-save]').addEventListener('click', () => save());
  bar.querySelector('[data-inline-publish]')?.addEventListener('click', () => save(true));
  bar.querySelector('[data-inline-cancel]').addEventListener('click', () => {
    if (!busy) restore();
  });
  browseButton.addEventListener('click', () => {
    if (busy || !leave()) return;
    browse = !browse;
    try {
      sessionStorage.setItem('srca:inline-browse', browse ? 'yes' : 'no');
    } catch {}
    showMode();
  });
  controls.querySelector('form').addEventListener('submit', () => {
    try {
      sessionStorage.removeItem('srca:inline-browse');
    } catch {}
  });
  function targetFor(event) {
    if (browse || event.target.closest('[data-inline-controls],.edit-panel,.edit-button')) return null;
    return (
      event.target.closest('[data-inline-target]') ||
      event.target.closest('button,a')?.querySelector('[data-inline-target]')
    );
  }
  for (const node of document.querySelectorAll('[data-inline-target]')) finishNode(node);
  document.addEventListener(
    'click',
    (event) => {
      const node = targetFor(event);
      if (!node) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (active?.node !== node) open(node);
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.target === active?.node) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) restore();
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          save();
        } else if (event.key === 'Enter' && !active.data.multiline) event.preventDefault();
        return;
      }
      const node = targetFor(event);
      if (node && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        open(node);
      }
    },
    true,
  );
  document.addEventListener('paste', (event) => {
    if (event.target !== active?.node) return;
    event.preventDefault();
    const value = event.clipboardData.getData('text/plain'),
      selection = getSelection();
    if (!selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(value);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  });
  document.addEventListener('input', (event) => {
    if (event.target === active?.node)
      requestAnimationFrame(() => {
        const rect = active?.node.getBoundingClientRect();
        if (
          rect &&
          (rect.top < controls.getBoundingClientRect().bottom + 12 ||
            rect.bottom > innerHeight - bar.offsetHeight - 20)
        )
          active.node.scrollIntoView({ block: 'center', behavior: 'instant' });
      });
  });
  window.addEventListener('beforeunload', (event) => {
    if (dirty()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  // Personal AI accounts are separate from site login and never stored in browser storage.
  const aiPanel = document.querySelector('.editor-ai-panel'),
    aiToggle = controls.querySelector('[data-ai-toggle]');
  const aiNode = (name) => aiPanel.querySelector('[data-ai-' + name + ']');
  let aiProviders = [],
    aiHistory = [],
    aiProposal = null,
    aiWorking = false,
    aiGeneration = 0;
  const aiTell = (message, error = false) => {
    aiNode('status').textContent = message;
    aiNode('status').classList.toggle('error', error);
  };
  const aiReady = (value) => {
    aiWorking = value;
    for (const control of aiPanel.querySelectorAll('button,select,input,textarea'))
      if (!control.closest('[data-code-panel]')) control.disabled = value;
  };
  const aiReset = () => {
    aiGeneration++;
    aiHistory = [];
    aiProposal = null;
    aiNode('chat').replaceChildren();
    aiNode('proposal').hidden = true;
    aiNode('selection').textContent = active
      ? 'Selected: ' + active.data.label + ' · ' + active.data.max + ' characters maximum'
      : 'Select wording on the page first.';
    aiTell('');
  };
  document.addEventListener('srca:inline-selection', aiReset);
  const aiLine = (role, content) => {
    const p = document.createElement('p'),
      label = document.createElement('strong');
    label.textContent = role === 'user' ? 'You: ' : 'AI: ';
    p.append(label, document.createTextNode(content));
    aiNode('chat').append(p);
    while (aiNode('chat').children.length > 6) aiNode('chat').firstElementChild.remove();
  };
  function aiProviderChanged() {
    aiReset();
    aiNode('key').value = '';
    aiNode('consent').checked = false;
    const provider = aiProviders.find((p) => p.id === aiNode('provider').value);
    if (!provider) return;
    aiNode('model').replaceChildren(
      ...provider.models.map(([id, label]) => {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = label;
        return option;
      }),
    );
    aiNode('key-link').href = provider.keyUrl;
    aiNode('connection').textContent = provider.connected
      ? provider.verifiedAt
        ? 'API request succeeded during this sign-in.'
        : 'Key saved for this sign-in. API access has not been verified.'
      : 'Not connected. Connect your own API key below.';
    aiNode('settings').open = !provider.connected;
  }
  async function aiLoad() {
    const selected = aiNode('provider').value,
      data = await api('/api/content/ai/accounts');
    aiProviders = data.providers;
    aiNode('provider').replaceChildren(
      ...aiProviders.map((p) => {
        const option = document.createElement('option');
        option.value = p.id;
        option.textContent = p.label;
        return option;
      }),
    );
    if (aiProviders.some((p) => p.id === selected)) aiNode('provider').value = selected;
    aiProviderChanged();
  }
  aiToggle.addEventListener('click', async () => {
    aiPanel.hidden = !aiPanel.hidden;
    aiToggle.setAttribute('aria-expanded', String(!aiPanel.hidden));
    if (aiPanel.hidden) return;
    try {
      if (!aiProviders.length) await aiLoad();
      aiNode('prompt').focus();
    } catch (error) {
      aiTell(error.message, true);
    }
  });
  const aiClose = () => {
    aiPanel.hidden = true;
    aiToggle.setAttribute('aria-expanded', 'false');
    aiToggle.focus();
  };
  aiNode('close').addEventListener('click', aiClose);
  aiPanel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      aiClose();
    }
  });
  aiNode('provider').addEventListener('change', aiProviderChanged);
  aiNode('model').addEventListener('change', aiReset);
  aiNode('connect').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (aiWorking) return;
    const key = aiNode('key').value;
    aiNode('key').value = '';
    aiReady(true);
    aiTell('Connecting…');
    try {
      await api('/api/content/ai/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': controls.dataset.csrf },
        body: JSON.stringify({
          provider: aiNode('provider').value,
          key,
          billingConsent: aiNode('consent').checked,
        }),
      });
      await aiLoad();
      aiTell('Connected. Your key will not be shown again.');
    } catch (error) {
      aiTell(error.message, true);
    } finally {
      aiReady(false);
    }
  });
  aiNode('disconnect').addEventListener('click', async () => {
    if (aiWorking) return;
    aiReady(true);
    try {
      await api('/api/content/ai/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': controls.dataset.csrf },
        body: JSON.stringify({ provider: aiNode('provider').value }),
      });
      await aiLoad();
      aiTell(
        'Disconnected from this sign-in. Other sessions are separate; revoke the key with your provider to disable it everywhere.',
      );
    } catch (error) {
      aiTell(error.message, true);
    } finally {
      aiReady(false);
    }
  });
  aiNode('clear').addEventListener('click', aiReset);
  aiNode('dismiss').addEventListener('click', () => {
    aiProposal = null;
    aiNode('proposal').hidden = true;
  });
  aiNode('ask').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (aiWorking || busy) return;
    if (!active) {
      aiTell('Close this panel and select wording on the page first.', true);
      return;
    }
    if (dirty()) {
      aiTell('Save or cancel your manual changes before asking AI.', true);
      return;
    }
    const provider = aiProviders.find((p) => p.id === aiNode('provider').value);
    if (!provider?.connected) {
      aiNode('settings').open = true;
      aiTell('Connect your own API account first.', true);
      return;
    }
    const prompt = aiNode('prompt').value.trim(),
      source = { target: active.data.target, field: active.data.field, version: active.data.version },
      generation = aiGeneration;
    aiProposal = null;
    aiNode('proposal').hidden = true;
    aiReady(true);
    aiTell('Waiting for ' + provider.label + '…');
    try {
      const data = await api('/api/content/ai/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': controls.dataset.csrf },
        body: JSON.stringify({
          ...source,
          provider: provider.id,
          model: aiNode('model').value,
          prompt,
          history: aiHistory.slice(-6),
        }),
      });
      if (generation !== aiGeneration) {
        aiTell(
          'Selection changed; the previous response was discarded. That request may still count toward your provider bill.',
        );
        return;
      }
      aiHistory.push(
        { role: 'user', content: prompt },
        { role: 'assistant', content: JSON.stringify({ reply: data.reply, value: data.value }) },
      );
      aiHistory = aiHistory.slice(-6);
      aiLine('user', prompt);
      aiLine('assistant', data.reply);
      aiNode('prompt').value = '';
      if (data.value !== null) {
        aiProposal = data;
        aiNode('before').textContent = data.source.value;
        aiNode('after').value = data.value;
        aiNode('after').maxLength = active.data.max;
        aiNode('proposal').hidden = false;
        aiNode('proposal').scrollIntoView({ block: 'nearest' });
        aiTell('Review the suggestion. Apply saves a draft; it does not publish.');
      } else aiTell('No change proposed. You can reply above.');
    } catch (error) {
      aiTell(error.message, true);
    } finally {
      aiReady(false);
    }
  });
  aiNode('apply').addEventListener('click', async () => {
    if (aiWorking || busy || !aiProposal) return;
    const source = aiProposal.source;
    if (
      !active ||
      active.data.target !== source.target ||
      active.data.field !== source.field ||
      active.data.version !== source.version ||
      dirty()
    ) {
      aiTell('Selection or wording changed. Discard this suggestion and ask again.', true);
      return;
    }
    const value = aiNode('after').value;
    if (!value.trim() || value.length > active.data.max) {
      aiTell('Use 1–' + active.data.max + ' characters.', true);
      return;
    }
    active.node.textContent = value;
    aiReady(true);
    await save(false);
    aiReady(false);
    if (active)
      aiTell(
        'The draft was not saved. Your suggested wording is still on the page; check the editing status below.',
        true,
      );
    else aiTell('Draft saved. Use Draft & history to review or publish it.');
  });
  // Repository proposals use the same personal provider connection, but explicit source/billing consent.
  const codeNode = (name) => aiPanel.querySelector('[data-code-' + name + ']');
  let codeWorking = false,
    codeReview = null,
    codeJob = null,
    codeTimer = null;
  const codeTell = (message, error = false) => {
    codeNode('status').textContent = message;
    codeNode('status').classList.toggle('error', error);
  };
  const codePost = (path, body) =>
    api('/api/content/ai/code/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': controls.dataset.csrf },
      body: JSON.stringify(body),
    });
  async function codeOpen(number) {
    const data = await api('/api/content/ai/code/proposals/' + number);
    codeReview = data;
    codeNode('review').hidden = false;
    codeNode('title').textContent = data.title;
    codeNode('link').href = data.url;
    codeNode('check').textContent = data.merged
      ? 'Merged. Deployment: ' + (data.deployment?.state || 'not queued')
      : data.closed
        ? 'Closed without merge.'
        : 'Validation: ' + data.check.state;
    if (data.deployment?.url) {
      const a = document.createElement('a');
      a.href = data.deployment.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = ' Open deployment ↗';
      codeNode('check').append(a);
    }
    codeNode('files').replaceChildren(
      ...data.files.map((file) => {
        const details = document.createElement('details'),
          summary = document.createElement('summary'),
          pre = document.createElement('pre');
        summary.textContent = file.path + ' (+' + file.additions + ' / −' + file.deletions + ')';
        pre.textContent = file.patch;
        details.append(summary, pre);
        return details;
      }),
    );
    codeNode('approve').disabled =
      !data.deploymentEnabled || (!data.merged && !data.check?.ready) || (!data.merged && data.closed);
    codeNode('confirm').value = '';
  }
  async function codeLoad() {
    const data = await api('/api/content/ai/code/status');
    codeNode('setup').textContent = !data.configured
      ? 'Owner setup needed: install the repository GitHub App and configure its signing key. See docs/SITE-CHANGES.md.'
      : data.deploymentEnabled
        ? 'GitHub connected. Approved changes can deploy to AWS.'
        : 'GitHub connected; owner AWS deployment setup is still needed.';
    codeNode('generate').disabled = !data.configured || codeWorking;
    codeNode('list').replaceChildren(
      ...data.proposals.map((pr) => {
        const p = document.createElement('p'),
          button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'Review proposal #' + pr.number;
        button.addEventListener('click', () =>
          codeOpen(pr.number).catch((error) => codeTell(error.message, true)),
        );
        p.append(button);
        return p;
      }),
    );
    if (codeReview) await codeOpen(codeReview.number);
  }
  async function codePoll() {
    if (!codeJob) return;
    try {
      const job = await api('/api/content/ai/code/jobs/' + codeJob);
      codeTell(job.message, job.state === 'failed');
      if (job.state === 'working') {
        codeTimer = setTimeout(codePoll, 2500);
        return;
      }
      codeWorking = false;
      codeJob = null;
      try {
        sessionStorage.removeItem('srca:code-job');
      } catch {}
      await codeLoad();
      if (job.pr) await codeOpen(job.pr);
    } catch (error) {
      codeWorking = false;
      codeTell(error.message + ' Use Refresh to look for a saved proposal before generating again.', true);
    }
  }
  codeNode('panel').addEventListener('toggle', () => {
    if (codeNode('panel').open) codeLoad().catch((error) => codeTell(error.message, true));
  });
  codeNode('form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (codeWorking || aiWorking) return;
    const provider = aiProviders.find((p) => p.id === aiNode('provider').value);
    if (!provider?.connected) {
      aiNode('settings').open = true;
      codeTell('Connect your own API account below first.', true);
      return;
    }
    codeWorking = true;
    codeNode('generate').disabled = true;
    codeTell('Starting the repository proposal…');
    try {
      const job = await codePost('proposals', {
        provider: provider.id,
        model: aiNode('model').value,
        prompt: codeNode('prompt').value,
        codeConsent: codeNode('consent').checked,
      });
      codeJob = job.id;
      try {
        sessionStorage.setItem('srca:code-job', codeJob);
      } catch {}
      await codePoll();
    } catch (error) {
      codeWorking = false;
      codeNode('generate').disabled = false;
      codeTell(error.message, true);
    }
  });
  codeNode('refresh').addEventListener('click', async () => {
    try {
      if (codeJob) {
        clearTimeout(codeTimer);
        await codePoll();
      } else await codeLoad();
    } catch (error) {
      codeTell(error.message, true);
    }
  });
  codeNode('deploy').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!codeReview || codeWorking) return;
    codeWorking = true;
    codeNode('approve').disabled = true;
    codeTell('Approving the reviewed revision and requesting deployment…');
    try {
      const answer = await codePost('proposals/' + codeReview.number + '/deploy', {
        head: codeReview.head,
        confirmation: codeNode('confirm').value,
      });
      codeTell(answer.message);
      await codeOpen(codeReview.number);
    } catch (error) {
      codeTell(error.message, true);
      await codeOpen(codeReview.number).catch(() => {});
    } finally {
      codeWorking = false;
    }
  });
  try {
    codeJob = sessionStorage.getItem('srca:code-job');
    if (codeJob) {
      codeWorking = true;
      void codePoll();
    }
  } catch {}

  // Complex section/photo forms and their consent controls remain available in the existing panel.
  const panel = document.createElement('dialog');
  panel.className = 'edit-panel';
  panel.setAttribute('aria-label', 'Edit this part of the page');
  panel.innerHTML =
    '<div class="edit-panel-bar"><strong class="edit-panel-title"></strong><button type="button" class="edit-panel-close">Close</button></div><iframe class="edit-panel-frame" title="Content editor"></iframe>';
  document.body.append(panel);
  const frame = panel.querySelector('iframe');
  const close = () => {
    panel.close();
    frame.src = 'about:blank';
  };
  panel.querySelector('.edit-panel-close').addEventListener('click', close);
  panel.addEventListener('cancel', close);
  const openPanel = (target, label) => {
    if (busy || !leave()) return;
    panel.querySelector('.edit-panel-title').textContent = label || 'Edit';
    frame.src = '/admin/content/open?' + new URLSearchParams({ target, embed: '1' });
    panel.showModal();
  };
  for (const button of document.querySelectorAll('[data-edit-all]'))
    button.addEventListener('click', () => openPanel(button.dataset.editAll, button.dataset.editLabel));
  for (const part of document.querySelectorAll('[data-edit]')) {
    const host = part.tagName === 'IMG' ? part.parentElement : part;
    if (getComputedStyle(host).position === 'static') host.classList.add('edit-host');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'edit-button' + (part.tagName === 'IMG' ? ' is-photo' : '');
    button.textContent = part.tagName === 'IMG' ? '✎ Photo' : 'Section settings';
    button.setAttribute('aria-label', 'Edit ' + (part.dataset.editLabel || 'this part'));
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openPanel(part.dataset.edit, part.dataset.editLabel);
    });
    host.prepend(button);
    if (part.dataset.edit.startsWith('page:')) discover(part);
  }
  async function discover(part) {
    try {
      const data = await api(
        '/api/content/inline-section?' + new URLSearchParams({ target: part.dataset.edit }),
      );
      const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT),
        nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      for (const node of nodes) {
        if (
          !node.textContent.trim() ||
          node.parentElement.closest(
            '[data-inline-target],button,input,textarea,select,script,style,.edit-button,[aria-hidden="true"]',
          )
        )
          continue;
        const matches = data.fields.filter((f) =>
          f.values.some((v) => typeof v === 'string' && v.trim() === node.textContent.trim()),
        );
        if (matches.length !== 1) continue;
        const span = document.createElement('span');
        span.className = 'inline-copy';
        span.tabIndex = 0;
        span.dataset.inlineTarget = data.target;
        span.dataset.inlineField = matches[0].field;
        span.textContent = node.textContent;
        node.replaceWith(span);
      }
    } catch {
      /* Section settings remains usable if field discovery is unavailable. */
    }
  }
  window.addEventListener('message', (event) => {
    if (
      event.origin !== location.origin ||
      event.source !== frame.contentWindow ||
      event.data?.type !== 'srca-content'
    )
      return;
    const url = new URL(location.href);
    url.searchParams.delete('preview');
    if (event.data.status === 'saved' && /^[a-f0-9-]{36}$/.test(event.data.previewId || ''))
      url.searchParams.set('preview', event.data.previewId);
    location.assign(url);
  });
})();
