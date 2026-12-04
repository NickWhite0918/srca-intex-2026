const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (['node_modules', '.git', '.local', 'artifacts'].includes(entry.name)) return [];
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(target) : target.endsWith('.js') ? [target] : [];
  });
}
let errors = 0;
for (const file of walk(root)) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) { errors++; console.error(result.stderr); }
}
if (fs.existsSync(path.join(root, 'infra/database-recovery.yaml'))) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'build-recovery-template.js'), '--check'], { encoding: 'utf8' });
  if (result.status !== 0) { errors++; console.error(result.stderr); }
}
if (fs.existsSync(path.join(root, 'infra/emergency-recovery.yaml'))) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'build-emergency-template.js'), '--check'], {encoding:'utf8'});
  if(result.status!==0){errors++;console.error(result.stderr);}
}
if (fs.existsSync(path.join(root, 'infra/recovery-rehearsal.base.yaml'))) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'build-rehearsal-template.js'), '--check'], { encoding: 'utf8' });
  if (result.status !== 0) { errors++; console.error(result.stderr); }
}
console.log(`JavaScript syntax and generated recovery source: ${errors ? `${errors} failure(s)` : 'passed'}`);
process.exitCode = errors ? 1 : 0;
