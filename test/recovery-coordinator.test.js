const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLiveRecovery } = require('../src/database-recovery');
const { createEmergencyRecovery } = require('../src/emergency-recovery');

test('website recovery forwards the verified actor to the independent coordinator without an app signing key', async () => {
  const calls = [];
  const config = { databaseRecoveryLiveEnabled: true, connection: { host: 'srca-synthetic.example.us-east-2.rds.amazonaws.com' } };
  const coordinator = {
    recoveryStatus: async id => ({ progress: { actor: id, status: 'queued' } }),
    startRecovery: async (id, input) => { calls.push({ id, input }); return { ok: true }; },
  };
  const service = createLiveRecovery(config, null, coordinator);
  assert.deepEqual(await service.status({ id: 'verified-admin' }), { actor: 'verified-admin', status: 'queued' });
  await service.start('snapshot', 'srca-pre-synthetic', '2026-12-04T00:00:00Z', { id: 'verified-admin' });
  assert.equal(calls[0].id, 'verified-admin');
  assert.equal(calls[0].input.host, config.connection.host);
  assert.match(calls[0].input.request, /^[a-f0-9-]{36}$/);
  assert.equal(createLiveRecovery({ ...config, databaseRecoveryLiveEnabled: false }, null, coordinator), null);
});

test('a private coordinator is available without a public URL and preserves safe duplicate errors', async () => {
  const calls = [];
  const service = createEmergencyRecovery({ emergencyRecoveryFunction: 'synthetic-function', awsRegion: 'us-east-2' }, {
    send: async command => {
      calls.push(JSON.parse(Buffer.from(command.input.Payload).toString()));
      return { Payload: Buffer.from(JSON.stringify({ ok: false, status: 409, message: 'A restore is already running.' })) };
    },
  });
  assert.equal(service.url, null);
  await assert.rejects(service.startRecovery('verified-admin', { mode: 'snapshot' }), error => error.status === 409 && error.recoveryError);
  assert.equal(calls[0].action, 'website-start');
});
