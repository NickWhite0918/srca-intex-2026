// Canonical CommonJS source for the inline Node 24 function. Build its CloudFormation copy with
// node scripts/build-recovery-template.js. No database passwords or application data reach this function.
function createHandler({ send, source, target, subnet, securityGroup, now = () => new Date() }) {
  const removable = new Set([
    'available',
    'failed',
    'incompatible-restore',
    'incompatible-network',
    'incompatible-parameters',
    'storage-full',
  ]);
  const denied = (code) => ({ ok: false, code });
  const timestamp = (value) => (value ? new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z') : null);
  const tagsOf = (instance) =>
    Object.fromEntries((instance.TagList || []).map((tag) => [tag.Key, tag.Value]));
  const managed = (instance) => tagsOf(instance).SRCARecoverySource === source;
  async function instance(identifier) {
    try {
      return (await send('DescribeDBInstances', { DBInstanceIdentifier: identifier })).DBInstances[0] || null;
    } catch (error) {
      if (['DBInstanceNotFound', 'DBInstanceNotFoundFault'].includes(error.name)) return null;
      throw error;
    }
  }
  function eligible(item, identifier = source) {
    const name = item.DBSnapshotIdentifier || '';
    return (
      item.DBInstanceIdentifier === identifier &&
      item.Engine === 'postgres' &&
      item.Encrypted === true &&
      ((item.SnapshotType === 'automated' && name.startsWith(`rds:${identifier}-`)) ||
        (item.SnapshotType === 'manual' && name.startsWith('srca-pre-')))
    );
  }
  async function snapshots(identifier) {
    const items = [];
    let Marker;
    do {
      const page = await send('DescribeDBSnapshots', {
        DBInstanceIdentifier: identifier,
        IncludeShared: false,
        IncludePublic: false,
        ...(Marker ? { Marker } : {}),
      });
      items.push(...page.DBSnapshots.filter((item) => eligible(item, identifier) && item.SnapshotCreateTime));
      Marker = page.Marker;
    } while (Marker);
    return items
      .sort((a, b) => new Date(b.SnapshotCreateTime) - new Date(a.SnapshotCreateTime))
      .slice(0, 14)
      .map((item) => ({
        id: item.DBSnapshotIdentifier,
        createdAt: timestamp(item.SnapshotCreateTime),
        type: item.SnapshotType,
        ready: item.Status === 'available',
      }));
  }
  async function status(host) {
    let identifier = source;
    let origin = await instance(source);
    if (host && origin?.Endpoint?.Address !== host) {
      if (typeof host !== 'string' || !/^srca-portal-live-[a-f0-9]{24}\.[a-z0-9-]+\.us-east-2\.rds\.amazonaws\.com$/.test(host))
        return denied('invalid');
      identifier = host.split('.')[0];
      origin = await instance(identifier);
      if (!origin || tagsOf(origin).SRCARecoveryRoot !== source || origin.Endpoint?.Address !== host)
        return denied('invalid');
    }
    const copy = await instance(target);
    const tags = copy ? tagsOf(copy) : {};
    let events = [];
    try {
      const result = await send('DescribeEvents', {
        SourceIdentifier: identifier, SourceType: 'db-instance', Duration: 10080, EventCategories: ['failure', 'failover'],
      });
      events = (result.Events || []).filter(event => event.Date).map(event => ({
        type: event.EventCategories?.includes('failover') ? 'Failover' : 'Failure', time: timestamp(event.Date),
      })).sort((a, b) => b.time.localeCompare(a.time)).slice(0, 5);
    } catch { /* The snapshot list remains usable if event history is unavailable. */ }
    return {
      ok: true,
      latest: timestamp(origin?.LatestRestorableTime),
      retention: origin?.BackupRetentionPeriod,
      sourceStatus: origin?.DBInstanceStatus,
      events,
      snapshots: await snapshots(identifier),
      target: copy
        ? {
            resource: managed(copy) ? copy.DbiResourceId : null,
            status: managed(copy) ? copy.DBInstanceStatus : 'unmanaged',
            snapshot: managed(copy) ? tags.SRCARecoveryPoint : null,
            expiresAt: managed(copy) ? tags.SRCARecoveryExpiresAt : null,
            removable: managed(copy) && removable.has(copy.DBInstanceStatus),
            endpoint:
              managed(copy) &&
              copy.DBInstanceStatus === 'available' &&
              !copy.PubliclyAccessible &&
              copy.StorageEncrypted
                ? copy.Endpoint?.Address || null
                : null,
          }
        : null,
    };
  }
  async function restore(event, action) {
    if (await instance(target)) return denied('restore_exists');
    const options = {
      DBInstanceClass: 'db.t4g.micro',
      AllocatedStorage: 20,
      DBSubnetGroupName: subnet,
      VpcSecurityGroupIds: [securityGroup],
      PubliclyAccessible: false,
      MultiAZ: false,
      DeletionProtection: false,
      CopyTagsToSnapshot: false,
      EnableCloudwatchLogsExports: [],
    };
    let operation, identifiers, point;
    if (action === 'restore') {
      const name = event.snapshot;
      if (typeof name !== 'string' || !/^(?:rds:)?[a-z0-9][a-z0-9-]{0,254}$/.test(name))
        return denied('invalid');
      const kind = name.startsWith('rds:') ? 'automated' : 'manual';
      if (!name.startsWith(kind === 'automated' ? `rds:${source}-` : 'srca-pre-'))
        return denied('snapshot_unavailable');
      const items = (await send('DescribeDBSnapshots', { DBSnapshotIdentifier: name, SnapshotType: kind }))
        .DBSnapshots;
      if (items.length !== 1 || !eligible(items[0]) || items[0].Status !== 'available')
        return denied('snapshot_unavailable');
      if (items[0].AllocatedStorage !== 20) return denied('capacity');
      operation = 'RestoreDBInstanceFromDBSnapshot';
      identifiers = { DBInstanceIdentifier: target, DBSnapshotIdentifier: name };
      point = timestamp(items[0].SnapshotCreateTime);
    } else {
      const value = event.time,
        date = new Date(value);
      if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) ||
        !Number.isFinite(date.valueOf()) ||
        timestamp(date) !== value
      )
        return denied('invalid');
      const origin = await instance(source);
      if (!origin || !origin.StorageEncrypted || origin.Engine !== 'postgres')
        return denied('snapshot_unavailable');
      if (origin.AllocatedStorage !== 20) return denied('capacity');
      const backups = (await send('DescribeDBInstanceAutomatedBackups', { DBInstanceIdentifier: source }))
        .DBInstanceAutomatedBackups;
      const window = backups.find(
        (item) => item.DbiResourceId === origin.DbiResourceId && item.RestoreWindow,
      )?.RestoreWindow;
      if (
        !window?.EarliestTime ||
        !window?.LatestTime ||
        date < new Date(window.EarliestTime) ||
        date > new Date(window.LatestTime)
      )
        return denied('snapshot_unavailable');
      operation = 'RestoreDBInstanceToPointInTime';
      identifiers = {
        SourceDBInstanceIdentifier: source,
        TargetDBInstanceIdentifier: target,
        RestoreTime: date,
      };
      point = timestamp(date);
    }
    await send(operation, {
      ...identifiers,
      ...options,
      Tags: [
        { Key: 'Project', Value: 'srca-intex' },
        { Key: 'SRCARecoverySource', Value: source },
        { Key: 'SRCARecoveryPoint', Value: point },
        { Key: 'SRCARecoveryExpiresAt', Value: new Date(now().valueOf() + 6 * 3600000).toISOString() },
      ],
    });
    return { ok: true };
  }
  async function remove(event) {
    const copy = await instance(target);
    if (!copy || !managed(copy) || copy.DbiResourceId !== event.target) return denied('target_changed');
    if (!removable.has(copy.DBInstanceStatus)) return denied('target_busy');
    await send('DeleteDBInstance', {
      DBInstanceIdentifier: target,
      SkipFinalSnapshot: true,
      DeleteAutomatedBackups: true,
    });
    return { ok: true };
  }
  async function candidate(event) {
    if (typeof event.request !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(event.request)
      || typeof event.host !== 'string' || !/^srca-[a-z0-9-]+\.[a-z0-9-]+\.us-east-2\.rds\.amazonaws\.com$/.test(event.host)) return denied('invalid');
    const identifier = 'srca-portal-live-' + event.request.replaceAll('-', '').slice(0, 24);
    const copy = await instance(identifier);
    if (!copy) return { ok: true, candidate: null };
    const labels = tagsOf(copy);
    const endpoint = copy.Endpoint?.Address;
    if (identifier === event.host.split('.')[0] || labels.Project !== 'srca-intex' || labels.SRCARecoveryRoot !== source
      || labels.SRCARecoverySource !== event.host.split('.')[0] || labels.SRCARecoveryRequest !== event.request
      || copy.Engine !== 'postgres' || copy.PubliclyAccessible || !copy.StorageEncrypted || !copy.DeletionProtection
      || (endpoint && (endpoint === event.host || !endpoint.startsWith(identifier + '.')))) return denied('target_changed');
    return { ok: true, candidate: { resource: copy.DbiResourceId, snapshot: labels.SRCARecoveryPoint,
      status: copy.DBInstanceStatus, endpoint: copy.DBInstanceStatus === 'available' ? endpoint : null } };
  }
  return async (event) => {
    if (source === target || !event || typeof event !== 'object' || Array.isArray(event))
      return denied('invalid');
    const action = event.action;
    try {
      if (action === 'status') return await status(event.host);
      if (action === 'candidate') return await candidate(event);
      if (['restore', 'latest'].includes(action)) return await restore(event, action);
      if (action === 'remove') return await remove(event);
      return denied('invalid');
    } catch (error) {
      const code = error.name;
      if (['DBInstanceAlreadyExists', 'DBInstanceAlreadyExistsFault'].includes(code))
        return denied('restore_exists');
      if (
        [
          'DBSnapshotNotFound',
          'DBSnapshotNotFoundFault',
          'InvalidDBSnapshotState',
          'InvalidDBSnapshotStateFault',
          'InvalidRestoreFault',
          'PointInTimeRestoreNotEnabled',
        ].includes(code)
      )
        return denied('snapshot_unavailable');
      if (
        [
          'InstanceQuotaExceeded',
          'InsufficientDBInstanceCapacity',
          'StorageQuotaExceeded',
          'FreeTierRestrictionException',
        ].includes(code)
      )
        return denied('capacity');
      console.error(JSON.stringify({ event: 'database_recovery.failed', action, code: code || 'Unknown' }));
      return denied('unavailable');
    }
  };
}
let runtime;
exports.handler = async (event) => {
  if (!runtime) {
    // CloudFormation inline functions use the SDK supplied by the supported Node 24 runtime.
    const sdk = require('@aws-sdk/client-rds');
    const rds = new sdk.RDSClient({ maxAttempts: 1 });
    runtime = createHandler({
      source: process.env.SOURCE,
      target: process.env.TARGET,
      subnet: process.env.SUBNET,
      securityGroup: process.env.SECURITY_GROUP,
      send: (operation, input) =>
        rds.send(new sdk[operation + 'Command'](input), { abortSignal: AbortSignal.timeout(6000) }),
    });
  }
  return runtime(event);
};
exports.createHandler = createHandler;
