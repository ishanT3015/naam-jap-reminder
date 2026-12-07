const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www');

// start clean, so a file deleted from the project doesn't linger in the app
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const name of ['index.html', 'styles.css', 'mala.css', 'app.js', 'mala.js', 'looks.js', 'devotional.js', 'splash.js', 'manifest.json', 'sw.js', 'fonts', 'sounds', 'assets']) {
    fs.cpSync(path.join(root, name), path.join(out, name), { recursive: true });
}

// icons/ also holds logo backups and Play Store art (~5 MB); ship only what the
// app uses: the About icon, and the web manifest's icons
const ICONS = ['app-icon-holo.png', 'icon-192.png', 'icon-512.png', 'icon.svg'];
fs.mkdirSync(path.join(out, 'icons'), { recursive: true });
for (const name of ICONS) {
    fs.copyFileSync(path.join(root, 'icons', name), path.join(out, 'icons', name));
}

console.log('Web app and offline assets copied to www.');
