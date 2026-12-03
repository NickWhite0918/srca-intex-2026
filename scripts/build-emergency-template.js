const fs = require('node:fs'), path = require('node:path');
const base = path.join(__dirname, '../infra');
const read = file => fs.readFileSync(path.join(base, file), 'utf8').replace(/\r\n/g, '\n');
const source = read('emergency-recovery-handler.js') + '\nconst RECOVERY_PAGE = ' + JSON.stringify(read('emergency-recovery.html')) + ';\n' + read('emergency-recovery-runtime.js');
const result = read('emergency-recovery.base.yaml').replace('          // GENERATED_EMERGENCY_SOURCE', source.trimEnd().split('\n').map(line => '          ' + line).join('\n'));
const output = path.join(base, 'emergency-recovery.yaml');
if (process.argv.includes('--check')) { if (read('emergency-recovery.yaml') !== result) throw Error('Rebuild the emergency recovery template.'); }
else fs.writeFileSync(output, result);
