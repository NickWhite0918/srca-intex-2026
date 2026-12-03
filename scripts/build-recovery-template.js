const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '../infra/database-recovery.yaml');
const source = fs.readFileSync(path.join(__dirname, '../infra/database-recovery-handler.js'), 'utf8').replace(/\r\n/g, '\n');
const template = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const start = template.indexOf('        ZipFile: |\n');
const end = template.indexOf('  WebRecoveryAccess:', start);
if (start < 0 || end < 0) throw Error('Recovery template source markers are missing.');
const result = template.slice(0, start) + '        ZipFile: |\n' + source.trimEnd().split('\n').map(line => '          ' + line).join('\n') + '\n' + template.slice(end);
if (process.argv.includes('--check')) {
  if (template !== result) throw Error('Run node scripts/build-recovery-template.js after changing the recovery handler.');
} else fs.writeFileSync(file, result);
