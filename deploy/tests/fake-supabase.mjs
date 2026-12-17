// Local PROVIDER DOUBLE of Supabase Auth for the deployment tests: serves a JWKS and mints ES256 test tokens.
// It is not Supabase, holds no real key, and only ever runs inside the disposable test network.
//   GET /auth/v1/.well-known/jwks.json
//   GET /mint?sub=<uuid>&email=<e>&kind=ok|expired|wrong-iss|wrong-aud|other-key|no-exp&ttl=<seconds>
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, createSign } from 'node:crypto';

const base = process.env.FAKE_SUPABASE_URL; // e.g. https://supabase.test
const mk = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const good = mk();
const other = mk();
const kid = 'test-key-1';
const b64 = (b) => Buffer.from(b).toString('base64url');

function sign(key, payload, keyId = kid) {
  const head = b64(JSON.stringify({ alg: 'ES256', typ: 'JWT', kid: keyId }));
  const body = b64(JSON.stringify(payload));
  const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key: key.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64(sig)}`;
}

function mint(q) {
  const now = Math.floor(Date.now() / 1000);
  const kind = q.get('kind') ?? 'ok';
  const ttl = Number(q.get('ttl') ?? 3600);
  const p = {
    sub: q.get('sub'),
    email: q.get('email'),
    aud: kind === 'wrong-aud' ? 'anon' : 'authenticated',
    iss: kind === 'wrong-iss' ? 'https://evil.test/auth/v1' : `${base}/auth/v1`,
    iat: now,
    exp: kind === 'expired' ? now - 3600 : now + ttl,
    role: 'authenticated',
  };
  if (kind === 'no-exp') delete p.exp;
  return sign(kind === 'other-key' ? other : good, p);
}

const jwk = { ...good.publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' };

createServer(
  { cert: readFileSync('/certs/fullchain.pem'), key: readFileSync('/certs/privkey.pem') },
  (req, res) => {
    const u = new URL(req.url, 'https://x');
    if (u.pathname === '/auth/v1/.well-known/jwks.json') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ keys: [jwk] }));
    }
    if (u.pathname === '/mint') {
      res.setHeader('content-type', 'text/plain');
      return res.end(mint(u.searchParams));
    }
    res.statusCode = 404;
    res.end();
  },
).listen(443, () => console.log('fake supabase up'));
