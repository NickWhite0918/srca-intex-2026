// A separate static distribution. Never starts the production server or loads credentials.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'portfolio');
const output = path.join(root, 'artifacts/portfolio');
fs.mkdirSync(output, { recursive: true });
fs.cpSync(path.join(root, 'public'), path.join(output, 'assets'), { recursive: true });
fs.cpSync(path.join(source, 'pages'), output, { recursive: true });
for (const file of ['demo.js', 'demo.css', 'portfolio-sw.js', '_headers', '_redirects']) fs.copyFileSync(path.join(source, file), path.join(output, file));
const shell = fs.readFileSync(path.join(source, 'workspace.html'), 'utf8');
for (const route of ['demo', 'admin', 'admin/contacts', 'admin/review', 'admin/content', 'admin/team', 'admin/help', 'admin/pitches', 'field', 'login']) {
  const directory = path.join(output, route);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'index.html'), shell);
}
fs.copyFileSync(path.join(root, 'public/favicon.png'), path.join(output, 'favicon.ico'));
console.log('Static portfolio built: artifacts/portfolio. No database, AWS credentials or runtime services required.');
