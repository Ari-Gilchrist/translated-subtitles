// Builds dist/dual-subtitles-for-youtube.zip containing the extension folder.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const out = path.join(dist, 'dual-subtitles-for-youtube.zip');
fs.mkdirSync(dist, { recursive: true });
fs.rmSync(out, { force: true });
execFileSync('zip', ['-qr', out, 'extension', 'README.md', 'LICENSE', 'PRIVACY.md'], { cwd: root });
console.log(`Wrote ${path.relative(root, out)}`);
