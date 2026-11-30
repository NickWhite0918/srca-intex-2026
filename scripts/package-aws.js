const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { ZipFile } = require('yazl');
async function main() {
  const root = path.join(__dirname, '..');
  const destination = path.join(root, 'artifacts');
  await fsp.mkdir(destination, { recursive: true });
  const zip = new ZipFile();
  const target = path.join(destination, 'srca-beanstalk.zip');
  const allowed = ['server.js', 'package.json', 'package-lock.json', 'Procfile', 'src', 'db', 'scripts', 'views', 'public', 'infra/certs', '.ebextensions', '.platform'];
  function add(relative) {
    const full = path.join(root, relative);
    if (!fs.existsSync(full)) return;
    if (fs.statSync(full).isDirectory()) for (const child of fs.readdirSync(full)) add(path.join(relative, child));
    else zip.addFile(full, relative.replaceAll('\\', '/'));
  }
  for (const relative of allowed) add(relative);
  const writing = new Promise((resolve, reject) => { zip.outputStream.pipe(fs.createWriteStream(target)).on('close', resolve).on('error', reject); });
  zip.end(); await writing;
  console.log('Created artifacts/srca-beanstalk.zip. It excludes .env, local data, test accounts, and node_modules.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
