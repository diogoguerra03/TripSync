/**
 * MapLibre draws in a web worker that Metro cannot bundle: left alone, the library derives its URL
 * from `import.meta.url` and the map stays blank. So the worker of the INSTALLED package is copied
 * into `public/`, which both the dev server and `expo export` serve as static files. The copy is
 * made from `metro.config.js` (every start and export loads it) and is not in source control.
 */
const fs = require('node:fs');
const path = require('node:path');

function copyMapWorker(root) {
  const manifest = require.resolve('maplibre-gl/package.json', { paths: [root] });
  const { version } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const source = path.join(path.dirname(manifest), 'dist', 'maplibre-gl-worker.mjs');
  const folder = path.join(root, 'public', 'maplibre-gl');
  // The version is in the name, so a browser never runs an older worker with a newer library.
  const target = path.join(folder, `maplibre-gl-worker-${version}.mjs`);
  const wanted = fs.readFileSync(source);
  if (fs.existsSync(target) && fs.readFileSync(target).equals(wanted)) return target;
  // Only copies are ever in this folder: older versions go.
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(target, wanted);
  return target;
}

module.exports = { copyMapWorker };
