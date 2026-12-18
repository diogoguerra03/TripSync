// Proves what a web export really contains, instead of trusting that `expo export` exited 0.
//   node scripts/verify-export-turnstile.mjs <export dir> off
//   node scripts/verify-export-turnstile.mjs <export dir> on <expected public site key>
// The Turnstile configuration is read from two EXPO_PUBLIC_* values that the bundler inlines into the code
// (src/lib/turnstile/config.ts), so the bundle shows exactly what the build was given:
//   off: turnstileConfig() is called with (undefined, undefined) and the site key appears nowhere;
//   on : turnstileConfig() is called with ("true", <the expected key>).
// Never prints a value other than the public key the caller passed in.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [dir, expectation, expectedKey] = process.argv.slice(2);

function* files(root) {
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(js|html|json)$/.test(name)) yield path;
  }
}

const problems = [];
if (
  !dir ||
  (expectation !== 'off' && expectation !== 'on') ||
  (expectation === 'on' && !expectedKey)
) {
  console.error('usage: verify-export-turnstile.mjs <export dir> off | on <site key>');
  process.exit(2);
}

const wiring = /turnstileConfig=function\(\)\{return [A-Za-z_$][\w$]*\(([^)]*)\)\}/;
const seen = [];
let keyHits = 0;
for (const file of files(dir)) {
  const text = readFileSync(file, 'utf8');
  const match = wiring.exec(text);
  if (match) seen.push(match[1]);
  if (expectedKey && text.includes(expectedKey)) keyHits += 1;
}

if (seen.length !== 1) {
  problems.push(
    `expected exactly one turnstileConfig() wiring in the bundle, found ${seen.length}`,
  );
} else if (expectation === 'off') {
  if (seen[0] !== 'void 0,void 0')
    problems.push('the challenge is not OFF in this export (turnstileConfig received a value)');
} else {
  const want = `"true","${expectedKey}"`;
  const alt = `'true','${expectedKey}'`;
  if (seen[0] !== want && seen[0] !== alt)
    problems.push('the challenge is not ON with the expected public site key in this export');
}
if (expectation === 'off' && expectedKey && keyHits > 0)
  problems.push('the site key appears in an export that must not enable the challenge');

if (problems.length > 0) {
  console.error(`Export check failed (${expectation}):\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
console.log(`Export check passed: Turnstile challenge is ${expectation.toUpperCase()} in ${dir}`);
