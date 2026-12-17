// Real-browser (headless Chrome) cross-origin check of the production edge: the web app origin is served over HTTPS from
// the static export (with the same rewrite rules as vercel.json), the API is the Compose stack behind Nginx. Everything is
// local: host names are mapped with Chrome's --host-resolver-rules, certificates are the disposable test ones.
//
//   node browser-xo.mjs <config.json> <export dir> <ca/cert dir>
// config.json: { "tokenA": "...", "tripId": "...", "apiPort": 18443, "appPort": 18450, "chrome": "C:\\...\\chrome.exe" }
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, statSync, mkdtempSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import os from 'node:os';

const [cfgFile, exportDir, certDir] = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
const vercel = JSON.parse(readFileSync(new URL('../../frontend/vercel.json', import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
const failed = [];
const check = (name, ok, detail = '') => {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    failed.push(name);
    console.log(`FAIL  ${name}  ${detail}`);
  }
};

const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.ttf': 'font/ttf' };
const page = readFileSync(new URL('./xo-page.html', import.meta.url), 'utf8');

// Static host with Vercel semantics: an existing file first, then the rewrites, otherwise 404.
const app = https
  .createServer({ cert: readFileSync(path.join(certDir, 'fullchain.pem')), key: readFileSync(path.join(certDir, 'privkey.pem')) }, (req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'https://x').pathname);
    if (p === '/__xo.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(page);
    }
    let file = path.join(exportDir, p);
    if (file.startsWith(path.resolve(exportDir)) && existsSync(file) && statSync(file).isFile()) {
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      return res.end(readFileSync(file));
    }
    if (vercel.rewrites.some((r) => new RegExp(`^${r.source}$`).test(p))) {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(readFileSync(path.join(exportDir, 'index.html')));
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  })
  .listen(cfg.appPort, '127.0.0.1');

const get = (p) =>
  new Promise((resolve) => {
    https.get({ host: '127.0.0.1', port: cfg.appPort, path: p, rejectUnauthorized: false }, (r) => {
      let b = '';
      r.on('data', (c) => (b += c));
      r.on('end', () => resolve({ status: r.statusCode, type: r.headers['content-type'], body: b }));
    });
  });

console.log('== Static export served with the vercel.json rewrites');
for (const p of ['/', '/login', '/reset-password', '/auth/callback', '/invitations/0b7d3d1e-6c5a-4b7e-9d9b-7f3a1d2c4e5f', '/trips/0b7d3d1e-6c5a-4b7e-9d9b-7f3a1d2c4e5f', '/trips/new']) {
  const r = await get(p);
  check(`deep link ${p} -> index.html`, r.status === 200 && /text\/html/.test(r.type) && /<div id="root"/.test(r.body), `${r.status} ${r.type}`);
}
for (const p of ['/_expo/static/js/web/missing.js', '/assets/missing.png', '/maplibre-gl/missing.js', '/robots.txt', '/missing.json']) {
  const r = await get(p);
  check(`missing file ${p} -> 404, not HTML`, r.status === 404);
}
check('favicon.ico is the real file', (await get('/favicon.ico')).status === 200);

console.log('== Headless Chrome');
const profile = mkdtempSync(path.join(os.tmpdir(), 'xo-chrome-'));
const chrome = spawn(
  cfg.chrome,
  [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`,
    '--remote-debugging-port=9334', '--ignore-certificate-errors',
    `--host-resolver-rules=MAP api.tripsync.test 127.0.0.1:${cfg.apiPort}, MAP app.tripsync.test 127.0.0.1:${cfg.appPort}, MAP evil.tripsync.test 127.0.0.1:${cfg.appPort}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);
async function cdp(url) {
  let list;
  for (let i = 0; i < 50; i++) {
    try {
      list = await (await fetch('http://127.0.0.1:9334/json/new?' + encodeURIComponent(url), { method: 'PUT' })).json();
      break;
    } catch {
      await sleep(200);
    }
  }
  const ws = new WebSocket(list.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) pending.get(d.id)(d.result ?? d.error);
    else events.push(d);
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Runtime.enable');
  await send('Log.enable');
  return { send, events, close: () => { ws.close(); fetch(`http://127.0.0.1:9334/json/close/${list.id}`); } };
}
async function run(origin, qs = '') {
  const t = await cdp(`${origin}/__xo.html?${qs}`);
  let out = null;
  for (let i = 0; i < 80 && !out; i++) {
    await sleep(500);
    const r = await t.send('Runtime.evaluate', { expression: "document.documentElement.dataset.done ? document.getElementById('out').textContent : ''", returnByValue: true });
    out = r?.result?.value || null;
  }
  const consoleMessages = t.events.filter((e) => e.method === 'Log.entryAdded').map((e) => e.params.entry.text);
  t.close();
  return { results: out ? JSON.parse(out) : null, consoleMessages };
}

const qs = `token=${encodeURIComponent(cfg.tokenA)}&trip=${cfg.tripId}`;
const good = await run('https://app.tripsync.test', qs);
check('page ran on the allowed origin', !!good.results, 'no result');
for (const [k, v] of Object.entries(good.results ?? {})) check(`allowed origin: ${k}`, v.ok, JSON.stringify(v).slice(0, 200));
const evil = await run('https://evil.tripsync.test', qs);
check('page ran on the foreign origin', !!evil.results, 'no result');
for (const [k, v] of Object.entries(evil.results ?? {})) {
  if (k.startsWith('blocked:')) check(`foreign origin: ${k} is blocked by the browser`, v.ok, JSON.stringify(v).slice(0, 200));
}
check('foreign origin got the API CORS refusal in the console', evil.consoleMessages.some((m) => /CORS|ERR_FAILED|Access-Control/i.test(m)), evil.consoleMessages.join(' | ').slice(0, 300));

chrome.kill();
app.close();
console.log(`\nSUMMARY: ${pass} passed, ${failed.length} failed`);
for (const f of failed) console.log(`  FAILED: ${f}`);
process.exit(failed.length ? 1 : 0);
