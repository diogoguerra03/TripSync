// Scans a static web export (default: dist) for credentials that must never be in the bundle. Prints file names and
// redacted categories only, never the matched text. Exit status 1 if anything is found.
//   node scripts/scan-export.mjs [dir]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'dist';
const rules = [
  ['Supabase secret key (sb_secret_)', /sb_secret_[A-Za-z0-9_-]{8,}/],
  ['Brevo API key (xkeysib-)', /xkeysib-[A-Za-z0-9_-]{16,}/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key id', /\bAKIA[0-9A-Z]{16}\b/],
  [
    'backend-only environment variable name',
    /\b(GEOAPIFY_API_KEY|UNSPLASH_ACCESS_KEY|GOOGLE_GEMINI_API_KEY|SUPABASE_SERVICE_ROLE_KEY|POSTGRES_PASSWORD|SUGGESTION_PROPOSAL_SECRET|TURNSTILE_SECRET_KEY|TURNSTILE_SECRET|CAPTCHA_SECRET|BREVO_API_KEY|BREVO_SENDER_EMAIL|TRIPSYNC_EMAIL_ENABLED)\b/,
  ],
  ['Turnstile secret key (0x4...)', /\b0x4[A-Za-z0-9_-]{32,}\b/],
  ['Turnstile dummy secret key', /\b[123]x0{28,}[A-Za-z0-9]{2}\b/],
  ['localhost backend fallback (localhost:8080)', /localhost:8080/],
  ['database URL with credentials', /(postgres(ql)?|jdbc:postgresql):\/\/[^\s"'\/]+:[^\s"'@]+@/],
];
const jwt = /eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g;

const findings = [];
let scanned = 0;
(function walk(d) {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else if (/\.(js|mjs|css|html|json|map|txt|svg)$/i.test(name) && s.size < 50 * 1024 * 1024) {
      scanned++;
      const text = readFileSync(p, 'utf8');
      for (const [label, re] of rules) if (re.test(text)) findings.push(`${p}: ${label}`);
      for (const m of text.matchAll(jwt)) {
        try {
          const role = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')).role;
          if (role === 'service_role') findings.push(`${p}: JWT with role service_role`);
        } catch {
          /* not a JWT */
        }
      }
    }
  }
})(dir);

console.log(`scanned ${scanned} text files in ${dir}`);
if (findings.length) {
  for (const f of new Set(findings)) console.error(`FOUND  ${f}`);
  process.exit(1);
}
console.log('no credentials found in the export');
