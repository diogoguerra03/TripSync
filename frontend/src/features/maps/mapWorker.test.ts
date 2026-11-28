/** The build step without which the map stays blank: scripts/map-worker.js. */
const fs = jest.requireActual('node:fs');
const os = jest.requireActual('node:os');
const path = jest.requireActual('node:path');
const { copyMapWorker } = jest.requireActual('../../../scripts/map-worker');

declare const __dirname: string;
let root: string;

/** A project with a MapLibre of that version installed. */
function install(version: string, code: string) {
  const library = path.join(root, 'node_modules', 'maplibre-gl');
  fs.mkdirSync(path.join(library, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(library, 'package.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(library, 'dist', 'maplibre-gl-worker.mjs'), code);
}
const served = () => fs.readdirSync(path.join(root, 'public', 'maplibre-gl'));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'map-worker-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('copies the installed worker under the name the renderer asks for, and replaces old ones', () => {
  install('1.0.0', 'one');
  const first = copyMapWorker(root);
  expect(served()).toEqual(['maplibre-gl-worker-1.0.0.mjs']);
  expect(fs.readFileSync(first, 'utf8')).toBe('one');

  const written = fs.statSync(first).mtimeMs;
  copyMapWorker(root);
  expect(fs.statSync(first).mtimeMs).toBe(written);

  install('2.0.0', 'two');
  copyMapWorker(root);
  expect(served()).toEqual(['maplibre-gl-worker-2.0.0.mjs']);
});

it('is run by every start and export, through the Metro configuration', () => {
  const config = fs.readFileSync(path.join(__dirname, '../../../metro.config.js'), 'utf8');
  expect(config).toMatch(/^copyMapWorker\(__dirname\);$/m);
});
