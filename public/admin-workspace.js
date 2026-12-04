(() => {
  document.addEventListener('change', event => {
    if (event.target.matches('[data-auto-submit]') && !event.target.form?.matches('[data-manual-filters]')) event.target.form?.requestSubmit();
  });
  for (const button of document.querySelectorAll('[data-dialog-open]')) button.addEventListener('click', () => document.getElementById(button.dataset.dialogOpen)?.showModal());
  for (const button of document.querySelectorAll('[data-dialog-close]')) button.addEventListener('click', () => button.closest('dialog')?.close());
  for (const dialog of document.querySelectorAll('dialog[data-start-open]')) { dialog.removeAttribute('open'); dialog.showModal(); }
  document.querySelectorAll('table thead th').forEach(th => {
    if (th.closest('[data-sort="off"]') || th.querySelector('a,button,input,select')) return;
    const label = th.textContent.trim();
    if (!label) return;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'table-sort'; button.textContent = label;
    button.setAttribute('aria-label', `${label}. Sort column`); th.replaceChildren(button);
  });
  document.addEventListener('click', event => {
    const clear = event.target.closest('[data-clear-filters]');
    if (clear) { event.preventDefault(); location.assign(clear.dataset.clearFilters); }
    const head = event.target.closest('th');
    if (!head || !head.closest('table') || head.closest('[data-sort="off"]')) return;
    const table = head.closest('table'), row = head.parentElement, index = [...row.children].indexOf(head), body = table.tBodies[0];
    if (!body || ![...body.rows].length || head.querySelector('a,button:not(.table-sort),input,select')) return;
    const headers = [...row.children];
    let direction = head.dataset.sortDirection === 'asc' ? 'desc' : head.dataset.sortDirection === 'desc' ? 'default' : 'asc';
    const originals = [...body.rows];
    if (!table._defaultRows) table._defaultRows = originals;
    headers.forEach(th => { th.removeAttribute('aria-sort'); th.dataset.sortDirection = ''; });
    if (direction === 'default') table._defaultRows.forEach(tr => body.append(tr));
    else {
      const values = value => {
        const cell = value.children[index]; if (!cell) return '';
        if (cell.dataset.sortValue) return cell.dataset.sortValue;
        return cell.textContent.trim().replace(/\s+/g, ' ');
      };
      [...body.rows].sort((a,b) => {
        let av=values(a), bv=values(b);
        const ad=Date.parse(av), bd=Date.parse(bv);
        const numericPattern = /^[\s$€£¥\d,.()-]+$/;
        const an=Number(av.replace(/[^\d.-]/g,'')), bn=Number(bv.replace(/[^\d.-]/g,''));
        const comparison = Number.isFinite(ad) && Number.isFinite(bd) ? ad-bd : numericPattern.test(av) && numericPattern.test(bv) && Number.isFinite(an) && Number.isFinite(bn) ? an-bn : av.localeCompare(bv,undefined,{numeric:true,sensitivity:'base'});
        const group = table.dataset.partition === 'frequency' ? ({once:0,monthly:1}[a.dataset.group] ?? 2) - ({once:0,monthly:1}[b.dataset.group] ?? 2) : 0;
        return group || (direction === 'asc' ? comparison : -comparison) || originals.indexOf(a)-originals.indexOf(b);
      }).forEach(tr => body.append(tr));
      head.setAttribute('aria-sort', direction === 'asc' ? 'ascending' : 'descending');
    }
    head.dataset.sortDirection = direction;
  });
})();
