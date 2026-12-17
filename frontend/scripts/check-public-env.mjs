// Build-time guard for the web export (Vercel buildCommand). Fails the build, naming variables only (never values), when
// the public configuration is missing or unsafe, and when a variable that is bundled into the app looks like a secret.
// Everything EXPO_PUBLIC_* ends up in the JavaScript bundle that every visitor downloads.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Variables from the environment win over .env files (Expo's own order is the same).
const fromFiles = {};
for (const name of ['.env', '.env.production', '.env.local', '.env.production.local']) {
  const file = join(root, name);
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(EXPO_PUBLIC_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) fromFiles[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
const env = { ...fromFiles };
for (const [k, v] of Object.entries(process.env))
  if (k.startsWith('EXPO_PUBLIC_')) env[k] = v ?? '';

const problems = [];
const need = (name) => (env[name] ?? '').trim();
const isHttps = (value) => {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
};
const isLocal = (value) => {
  try {
    const h = new URL(value).hostname.toLowerCase();
    return (
      h === 'localhost' || h.endsWith('.localhost') || /^(127\.|0\.0\.0\.0$|\[?::1\]?$)/.test(h)
    );
  } catch {
    return false;
  }
};

const api = need('EXPO_PUBLIC_API_URL');
if (!api) problems.push('EXPO_PUBLIC_API_URL is not set (the https URL of the backend API)');
else if (!isHttps(api) || isLocal(api))
  problems.push('EXPO_PUBLIC_API_URL must be an https URL that is not localhost');
else {
  const u = new URL(api);
  if (u.search || u.hash)
    problems.push('EXPO_PUBLIC_API_URL must not have a query string or a fragment');
}

const sb = need('EXPO_PUBLIC_SUPABASE_URL');
if (!sb || !isHttps(sb) || isLocal(sb))
  problems.push('EXPO_PUBLIC_SUPABASE_URL must be the https URL of the Supabase project');

const key = need('EXPO_PUBLIC_SUPABASE_ANON_KEY');
if (!key || /^(your_|<|changeme)/i.test(key))
  problems.push('EXPO_PUBLIC_SUPABASE_ANON_KEY is not set');
else if (!key.startsWith('sb_publishable_')) {
  problems.push('EXPO_PUBLIC_SUPABASE_ANON_KEY must be a publishable key (sb_publishable_...)');
}

const jwtRole = (value) => {
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role ?? null;
  } catch {
    return null;
  }
};
for (const [name, value] of Object.entries(env)) {
  if (/(SECRET|SERVICE_ROLE|PRIVATE|PASSWORD|PASSWD|CREDENTIAL)/i.test(name)) {
    problems.push(
      `${name} is a public variable with a secret-looking name: it would be shipped to every visitor`,
    );
  }
  if (
    /^sb_secret_/.test(value) ||
    jwtRole(value) === 'service_role' ||
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value)
  ) {
    problems.push(`${name} holds a secret credential: it would be shipped to every visitor`);
  }
  // Provider keys belong to the backend only.
  if (/(GEOAPIFY|UNSPLASH|GEMINI|GOOGLE_GEMINI)/i.test(name) && /KEY/i.test(name)) {
    problems.push(`${name} must not be a public variable (provider keys are backend-only)`);
  }
}

if (problems.length > 0) {
  console.error('Public configuration check failed:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('Public configuration check passed (EXPO_PUBLIC_* names only; no values are printed).');
