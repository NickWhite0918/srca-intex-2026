const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '../infra');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const indent = text => text.trimEnd().split('\n').map(line => line ? '          ' + line : '').join('\n');
const coordinator = read('emergency-recovery-handler.js') + '\nconst RECOVERY_PAGE = "";\n' + read('emergency-recovery-runtime.js');
const result = read('recovery-rehearsal.base.yaml')
  .replace('          // GENERATED_METADATA_SOURCE', indent(read('database-recovery-handler.js')))
  .replace('          // GENERATED_COORDINATOR_SOURCE', indent(coordinator));
if (process.argv.includes('--check')) {
  if (read('recovery-rehearsal.yaml') !== result) throw Error('Rebuild the rehearsal template.');
} else fs.writeFileSync(path.join(root, 'recovery-rehearsal.yaml'), result);
