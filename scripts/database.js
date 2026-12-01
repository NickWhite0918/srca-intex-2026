require('dotenv').config({ quiet: true });
const fs = require('node:fs/promises');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { seed, examples } = require('../db/seed');
async function main() {
  const action = process.argv[2];
  if (action === 'sql') {
    let sql = '';
    const migrationFiles = (await fs.readdir(path.join(__dirname, '../db/migrations'))).filter(name => name.endsWith('.js')).sort();
    for (const name of migrationFiles) await require(path.join(__dirname, '../db/migrations', name)).up({ raw: async text => { sql += text; } });
    const escape = value => value === null ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`;
    const seedSql = examples.map(row => `INSERT INTO initiatives (${Object.keys(row).join(',')}) VALUES (${Object.values(row).map(escape).join(',')}) ON CONFLICT(id) DO NOTHING;`).join('\n');
    await fs.writeFile(path.join(__dirname, '../db/schema.sql'), `-- Generated from the ordered migration history. For a NEW, EMPTY database only.\nBEGIN;\n${sql.replace(/^[ \t]+$/gm, '')}\n${seedSql}\nCOMMIT;\n`);
    console.log('Wrote db/schema.sql (schema and clearly labeled sample initiatives).');
    return;
  }
  const db = createDatabase(loadConfig());
  try {
    if (action === 'migrate') { const [, completed] = await db.migrate.latest(); console.log(`Applied ${completed.length} migration(s).`); }
    else if (action === 'seed') { await seed(db); console.log('Sample initiative seed complete. Existing rows were preserved.'); }
    else throw new Error('Use migrate, seed, or sql.');
  } finally { await db.destroy(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
