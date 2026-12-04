const { randomUUID } = require('node:crypto');
const { requireRole, audit, rateLimit } = require('../security');
const { recoveryError, snapshotId, resourceId, restoreTime } = require('../database-recovery');

const page = '/admin/database-recovery';
const admin = requireRole('admin');
const saveSession = req => new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
const pending = req => req.session?.databaseRecoveryCandidate;
const fresh = stage => stage?.verification?.until > Date.now();
const associate = (stage, candidate) => candidate && candidate.snapshot === stage.time ? { ...candidate, staged: true } : null;
const notices = new Map([
  ['prepared', 'Private restore requested. Refresh this page to check its status. The live app has not been switched.'],
  ['live', 'Live recovery requested. Refresh this page to check progress. Sign in again after the switch.'],
  ['restoring', 'Restore requested. The recovered database can take several minutes to become available.'],
  ['removing', 'Removal requested. Refresh to see when AWS has removed the recovery copy.'],
]);

function mountDatabaseRecovery(app, { db, config, emergency, recovery, liveRecovery }) {
  function render(res, data = {}) {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer')
      .render('admin/database-recovery', {
        title: 'Database backup & restore', enabled: Boolean(recovery),
        state: null, confirmation: null, error: null, notice: null, verified: null,
        liveEnabled: Boolean(liveRecovery), liveStatus: null, stagedPending: false, promotable: false, ...data,
      });
  }

  async function show(req, res, action = null, value = null) {
    try {
      if (!recovery) {
        if (action) res.status(503);
        return render(res);
      }
      const [state, liveStatus] = await Promise.all([
        recovery.status(), liveRecovery?.status().catch(() => ({ status: 'unavailable' })),
      ]);
      let confirmation = null;
      const stage = liveRecovery && pending(req);
      const candidate = stage && associate(stage, await recovery.candidate(stage.request));
      if (candidate) state.target = candidate;
      const promotable = Boolean(candidate?.endpoint && fresh(stage) && stage.verification.resource === candidate.resource && !stage.promoting);
      if (action === 'promote') {
        if (!promotable || candidate.resource !== value) throw recoveryError('target_changed');
        confirmation = { action, value, label: stage.time, shownAt: new Date().toISOString() };
      }
      if (action === 'restore' || action === 'latest') {
        const recoveryTime = action === 'restore'
          ? state.snapshots.find(item => item.id === value && item.ready)?.createdAt
          : state.latest;
        if (!recoveryTime) throw recoveryError('snapshot_unavailable');
        if (state.target || stage) throw recoveryError('restore_exists');
        confirmation = { action, value: action === 'latest' ? recoveryTime : value, label: recoveryTime,
          newer: state.latest && state.latest > recoveryTime, shownAt: new Date().toISOString() };
      }
      if (action === 'remove') {
        if (!state.target || typeof value !== 'string' || state.target.resource !== value) throw recoveryError('target_changed');
        if (!state.target.removable) throw recoveryError('target_busy');
        confirmation = { action, value, label: state.target.snapshot };
      }
      render(res, { state, confirmation, liveStatus, stagedPending: Boolean(stage && !candidate),
        promotable, verified: promotable ? stage.verification.counts : null, notice: notices.get(req.query.notice) });
    } catch (error) {
      if (!error.recoveryError) throw error;
      render(res.status(error.status), { error: error.message });
    }
  }

  const enrollment = (res, result = null, error = '') => res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').render('admin/emergency-recovery', {title:'Emergency recovery sign-in',configured:!!emergency,result,error});
  app.get(page+'/emergency',admin,(req,res)=>enrollment(res));
  app.post(page+'/emergency',admin,rateLimit(db,config,'emergency-enroll',6),async(req,res)=>{
    try { enrollment(res,await require('../emergency-recovery').enrollAdministrator(db,req.user,req.body,config.encryptionKey,emergency)); }
    catch(error){if(![400,503].includes(error.status))throw error;res.status(error.status);enrollment(res,null,error.message);}
  });
  app.get(page, admin, (req, res) => show(req, res));
  app.post(`${page}/verify`, admin, async (req, res) => {
    try {
      const target = req.body?.target;
      if (!recovery) throw recoveryError('unavailable');
      if (typeof target !== 'string' || !resourceId.test(target)) throw recoveryError('invalid');
      const stage = liveRecovery && pending(req);
      if (stage) {
        if (stage.promoting) throw recoveryError('live_busy');
        const candidate = associate(stage, await recovery.candidate(stage.request));
        if (!candidate?.endpoint || candidate.resource !== target) throw recoveryError('target_changed');
        const counts = await recovery.verify(target, stage.request);
        stage.verification = { resource: target, counts, until: Date.now() + 10 * 60 * 1000 };
        await saveSession(req);
        return res.redirect(303, page);
      }
      const verified = await recovery.verify(target);
      const state = await recovery.status();
      if (state.target?.resource !== target) throw recoveryError('target_changed');
      render(res, { state, verified });
    } catch (error) {
      if (!error.recoveryError) throw error;
      render(res.status(error.status), { error: error.message });
    }
  });
  app.get(`${page}/promote`, admin, (req, res) => show(req, res, 'promote', req.query.target));
  app.post(`${page}/promote`, admin, async (req, res) => {
    try {
      if (!recovery || !liveRecovery) throw recoveryError('unavailable');
      const stage = pending(req);
      if (!fresh(stage) || stage.promoting) throw recoveryError('target_changed');
      const { target, confirmed_time: time, confirm } = req.body;
      if (typeof target !== 'string' || !resourceId.test(target) || confirm !== 'yes' || time !== stage.time
        || stage.verification.resource !== target) throw recoveryError('invalid');
      const candidate = associate(stage, await recovery.candidate(stage.request));
      if (!candidate?.endpoint || candidate.resource !== target) throw recoveryError('target_changed');
      await audit(db, req.user.id, 'database_recovery.live_requested', 'database_recovery', target, { recovery_time: time });
      // An uncertain dispatch must not expose another promote button.
      stage.promoting = true;
      await saveSession(req);
      await liveRecovery.start(stage.mode, stage.point, stage.time, { phase: 'promote', request: stage.request, resource: target });
      res.redirect(303, `${page}?notice=live`);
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
        if (liveRecovery && ['restore', 'latest'].includes(action)) {
          const state = await recovery.status();
          if (state.target || pending(req)) throw recoveryError('restore_exists');
          const selectedTime = action === 'restore'
            ? state.snapshots.find(item => item.id === value && item.ready)?.createdAt
            : state.latest && value <= state.latest && value;
          if (!selectedTime || selectedTime !== req.body.confirmed_time) throw recoveryError('snapshot_unavailable');
          const stage = { request: randomUUID(), mode: action === 'restore' ? 'snapshot' : 'time',
            point: value, time: selectedTime };
          await audit(db, req.user.id, 'database_recovery.prepare_requested', 'database_recovery', stage.request, { recovery_time: selectedTime });
          req.session.databaseRecoveryCandidate = stage;
          await saveSession(req);
          await liveRecovery.start(stage.mode, stage.point, stage.time, { phase: 'prepare', request: stage.request });
          return res.redirect(303, `${page}?notice=prepared`);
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
