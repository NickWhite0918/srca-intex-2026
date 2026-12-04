require('dotenv').config({ quiet: true });
const readline = require('node:readline');
const { Writable } = require('node:stream');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const testLogin = require('../src/test-login');
async function main() {
  const action = process.argv[2];
  if (!['enable', 'disable', 'status'].includes(action)) throw Error('Use enable, disable or status.');
  let password;
  if (action === 'enable') {
    if (!process.stdin.isTTY || !process.argv.includes('--approve-live-admin'))
      throw Error('Enable requires a private interactive terminal and --approve-live-admin. This grants FULL LIVE ADMIN without MFA for seven days.');
    const output = new Writable({ write(chunk, encoding, callback) { callback(); } });
    const terminal = readline.createInterface({ input: process.stdin, output, terminal: true });
    process.stdout.write('Test password (12–200 characters, hidden): ');
    try { password = await new Promise(resolve => terminal.question('', resolve)); }
    finally { terminal.close(); process.stdout.write('\n'); }
  }
  const db = createDatabase(loadConfig());
  try {
    if (action === 'enable') {
      const result = await testLogin.enable(db, { password });
      console.log(JSON.stringify({ username: result.username, expiresAt: result.expiresAt, access: 'FULL LIVE ADMIN; no MFA' }));
    } else if (action === 'disable') console.log(await testLogin.disable(db) ? 'Test access disabled; sessions revoked.' : 'No test account configured.');
    else {
      const user = await db('staff_users').where({ login_name: testLogin.NAME }).first('id', 'role', 'active', 'login_name', 'test_login_until');
      console.log(JSON.stringify({ configured: Boolean(user), enabled: testLogin.available(user), expiresAt: user?.test_login_until || null }));
    }
  } finally { password = null; await db.destroy(); }
}
main().catch(error => { console.error(error.code ? 'Test-account operation failed. Review account state privately.' : error.message); process.exitCode = 1; });
