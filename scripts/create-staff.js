require('dotenv').config({ quiet: true });
const { randomUUID } = require('node:crypto');
const readline = require('node:readline');
const { Writable } = require('node:stream');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { hashPassword, audit } = require('../src/security');
async function main() {
  if (!process.stdin.isTTY) throw new Error('Run staff:create in an interactive terminal. Passwords are entered privately, never as command arguments.');
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding); callback(); } });
  const terminal = readline.createInterface({ input: process.stdin, output, terminal: true });
  const ask = prompt => new Promise(resolve => terminal.question(prompt, resolve));
  let email, name, role, password;
  try {
    email = (await ask('Staff email: ')).trim().toLowerCase();
    name = (await ask('Display name: ')).trim();
    role = (await ask('Role (admin/editor/viewer): ')).trim();
    process.stdout.write('Initial password (12–200 characters, hidden): '); muted = true;
    password = await ask(''); muted = false; process.stdout.write('\n');
  } finally { muted = false; terminal.close(); }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || name.length > 120 || !['admin','editor','viewer'].includes(role) || password.length < 12 || password.length > 200) throw new Error('Check the email, name, role and password length.');
  const db = createDatabase(loadConfig());
  try {
    const id = randomUUID();
    await db.transaction(async tx => { await tx.raw('SELECT pg_advisory_xact_lock(20261201, 2)'); if(!await tx('staff_roles').where({slug:role}).whereNull('deleted_at').first())throw new Error('That role is unavailable. Use Manage staff to choose an active role.'); await tx('staff_users').insert({ id, email, display_name: name, role, password_hash: await hashPassword(password) }); await audit(tx, null, 'staff.provisioned', 'staff', id, { role }); });
    console.log('Staff account created. The user enrolls their own authenticator on first sign-in.');
  } finally { password = null; await db.destroy(); }
}
main().catch(error => { console.error(error.code === '23505' ? 'A staff account with that email already exists.' : error.message); process.exitCode = 1; });
