import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/src');
fs.mkdirSync(root, { recursive: true });
const assets = ['index.html', 'style.css', 'config.js', 'app.js', 'reset-password.html', 'reset-password.js', 'manifest.webmanifest', 'service-worker.js', 'app-icon.svg'];
for (const name of assets) {
  const from = path.join(source, name);
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(root, name));
}
console.log(`[Mobile Assets] Packaged ${assets.filter(name => fs.existsSync(path.join(root, name))).length} web assets. This does not produce a native APK.`);
