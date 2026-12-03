const { requireRole, audit } = require('../security');
const { recoveryError, snapshotId, resourceId, restoreTime } = require('../database-recovery');

const page = '/admin/database-recovery';
const admin = requireRole('admin');
const notices = new Map([
  ['restoring', 'Restore requested. The recovered database can take several minutes to become available.'],
  ['removing', 'Removal requested. Refresh to see when AWS has removed the recovery copy.'],
]);

function mountDatabaseRecovery(app, { db, recovery }) {
  function render(res, data = {}) {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer')
      .render('admin/database-recovery', {
        title: 'Database backup & restore', enabled: Boolean(recovery),
        state: null, confirmation: null, error: null, notice: null, verified: null, ...data,
      });
  }

  async function show(req, res, action = null, value = null) {
    try {
      if (!recovery) {
        if (action) res.status(503);
        return render(res);
      }
      const state = await recovery.status();
      let confirmation = null;
      if (action === 'restore' || action === 'latest') {
        const recoveryTime = action === 'restore'
          ? state.snapshots.find(item => item.id === value && item.ready)?.createdAt
          : state.latest;
        if (!recoveryTime) throw recoveryError('snapshot_unavailable');
        if (state.target) throw recoveryError('restore_exists');
        confirmation = { action, value: action === 'latest' ? recoveryTime : value, label: recoveryTime };
      }
      if (action === 'remove') {
        if (!state.target || typeof value !== 'string' || state.target.resource !== value) throw recoveryError('target_changed');
        if (!state.target.removable) throw recoveryError('target_busy');
        confirmation = { action, value, label: state.target.snapshot };
      }
      render(res, { state, confirmation, notice: notices.get(req.query.notice) });
    } catch (error) {
      if (!error.recoveryError) throw error;
      render(res.status(error.status), { error: error.message });
    }
  }

  app.get(page, admin, (req, res) => show(req, res));
  app.post(`${page}/verify`, admin, async (req, res) => {
    try {
      const target = req.body?.target;
      if (!recovery) throw recoveryError('unavailable');
      if (typeof target !== 'string' || !resourceId.test(target)) throw recoveryError('invalid');
      const verified = await recovery.verify(target);
      const state = await recovery.status();
      if (state.target?.resource !== target) throw recoveryError('target_changed');
      render(res, { state, verified });
    } catch (error) {
      if (!error.recoveryError) throw error;
      render(res.status(error.status), { error: error.message });
    }
  });
  for (const [action, pattern, field, notice] of [
    ['restore', snapshotId, 'snapshot', 'restoring'],
    ['latest', restoreTime, 'time', 'restoring'],
    ['remove', resourceId, 'target', 'removing'],
  ]) {
    app.get(`${page}/${action}`, admin, (req, res) => show(req, res, action, req.query[field]));
    app.post(`${page}/${action}`, admin, async (req, res) => {
      try {
        if (!recovery) throw recoveryError('unavailable');
        const value = field ? req.body?.[field] : null;
        if ((pattern && (typeof value !== 'string' || !pattern.test(value))) || req.body.confirm !== 'yes') {
          throw recoveryError('invalid');
        }
        // Record intent before dispatch. A timed-out response can still have started the AWS operation.
        await audit(db, req.user.id, `database_recovery.${action}_requested`, 'database_recovery', value);
        await recovery[action](value);
        res.redirect(303, `${page}?notice=${notice}`);
      } catch (error) {
        if (!error.recoveryError) throw error;
        render(res.status(error.status), { error: error.message });
      }
    });
  }
}

module.exports = { mountDatabaseRecovery };
