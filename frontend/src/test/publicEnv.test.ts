// Same convention as vercelConfig.test.ts: no @types/node in this project, so Node modules come through jest.
const { spawnSync } = jest.requireActual('node:child_process') as {
  spawnSync: (
    cmd: string,
    args: string[],
    opts: Record<string, unknown>,
  ) => { status: number | null; stdout: string; stderr: string };
};
const { mkdtempSync, rmSync, writeFileSync } = jest.requireActual('node:fs') as {
  mkdtempSync: (prefix: string) => string;
  rmSync: (path: string, opts?: Record<string, unknown>) => void;
  writeFileSync: (path: string, data: string) => void;
};
const { tmpdir } = jest.requireActual('node:os') as { tmpdir: () => string };
const { join } = jest.requireActual('node:path') as { join: (...parts: string[]) => string };

declare const __dirname: string;

/** scripts/check-public-env.mjs and scripts/scan-export.mjs, run as the Vercel build runs them. */

const script = join(__dirname, '..', '..', 'scripts', 'check-public-env.mjs');
const BASE = {
  EXPO_PUBLIC_API_URL: 'https://api.example.test',
  EXPO_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_exampleexampleexample',
};

function run(extra: Record<string, string>) {
  // The empty defaults also override anything in a developer's own .env.
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    EXPO_PUBLIC_TURNSTILE_ENABLED: '',
    EXPO_PUBLIC_TURNSTILE_SITE_KEY: '',
    ...BASE,
    ...extra,
  };
  // Keep the developer's own variables and .env out of it: everything EXPO_PUBLIC_ comes from here.
  const result = spawnSync(process.execPath, [script], {
    env,
    encoding: 'utf8',
    cwd: join(__dirname, '..', '..', 'src'),
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

const SITE = '0x4AAAAAAAExampleSiteKey1';

describe('check-public-env: Turnstile', () => {
  it('passes with no Turnstile variables and says the challenge is off', () => {
    const r = run({});
    expect(r.code).toBe(0);
    expect(r.out).toContain('Turnstile challenge: OFF');
  });

  it('a site key without the flag leaves the challenge off, and says so', () => {
    const r = run({ EXPO_PUBLIC_TURNSTILE_SITE_KEY: SITE });
    expect(r.code).toBe(0);
    expect(r.out).toContain('site key is present, but the enable flag is not "true"');
  });

  it('flag and site key turn it on', () => {
    const r = run({ EXPO_PUBLIC_TURNSTILE_ENABLED: 'true', EXPO_PUBLIC_TURNSTILE_SITE_KEY: SITE });
    expect(r.code).toBe(0);
    expect(r.out).toContain('Turnstile challenge: ON');
  });

  it('refuses the flag without a site key, and an odd flag value', () => {
    expect(run({ EXPO_PUBLIC_TURNSTILE_ENABLED: 'true' }).code).toBe(1);
    expect(run({ EXPO_PUBLIC_TURNSTILE_ENABLED: 'yes' }).code).toBe(1);
  });

  it('refuses a secret key in any form, without printing it', () => {
    const secret = '0x4' + 'B'.repeat(35);
    const r = run({ EXPO_PUBLIC_TURNSTILE_SITE_KEY: secret });
    expect(r.code).toBe(1);
    expect(r.out).not.toContain(secret);
    expect(
      run({ EXPO_PUBLIC_TURNSTILE_SITE_KEY: '1x0000000000000000000000000000000AA' }).code,
    ).toBe(1);
    expect(run({ EXPO_PUBLIC_TURNSTILE_SECRET_KEY: 'whatever' }).code).toBe(1);
  });

  it('allows a Cloudflare test key outside production, and refuses it in a production build', () => {
    const dev = {
      EXPO_PUBLIC_TURNSTILE_ENABLED: 'true',
      EXPO_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    };
    expect(run(dev).code).toBe(0);
    expect(run({ ...dev, VERCEL_ENV: 'preview' }).code).toBe(0);
    expect(run({ ...dev, VERCEL_ENV: 'production' }).code).toBe(1);
  });
});

describe('scan-export: Turnstile', () => {
  const scan = join(__dirname, '..', '..', 'scripts', 'scan-export.mjs');
  function scanOf(content: string) {
    const dir = mkdtempSync(join(tmpdir(), 'tripsync-scan-'));
    try {
      writeFileSync(join(dir, 'bundle.js'), content);
      return spawnSync(process.execPath, [scan, dir], { encoding: 'utf8' }).status;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('lets the public site key, the script address and the test site key through', () => {
    expect(
      scanOf(
        'var k="0x4AAAAAAAExampleSiteKey1";var s="https://challenges.cloudflare.com/turnstile/v0/api.js";var t="1x00000000000000000000AA";',
      ),
    ).toBe(0);
  });

  it('fails on a Turnstile secret key, real-looking or dummy', () => {
    expect(scanOf(`var s="0x4${'C'.repeat(35)}";`)).toBe(1);
    expect(scanOf('var s="1x0000000000000000000000000000000AA";')).toBe(1);
    expect(scanOf('var n="TURNSTILE_SECRET_KEY";')).toBe(1);
  });
});

describe('verify-export-turnstile: what an export really contains', () => {
  const verify = join(__dirname, '..', '..', 'scripts', 'verify-export-turnstile.mjs');
  const KEY = '1x00000000000000000000AA';
  const OFF = 'e.turnstileConfig=function(){return o(void 0,void 0)}';
  const ON = `e.turnstileConfig=function(){return n("true","${KEY}")}`;

  function check(content: string, ...args: string[]) {
    const dir = mkdtempSync(join(tmpdir(), 'tripsync-verify-'));
    try {
      writeFileSync(join(dir, 'bundle.js'), content);
      return spawnSync(process.execPath, [verify, dir, ...args], { encoding: 'utf8' }).status;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('accepts an OFF bundle as off and an ON bundle as on with the expected key', () => {
    expect(check(OFF, 'off')).toBe(0);
    expect(check(ON, 'on', KEY)).toBe(0);
  });

  it('refuses an export that is not what the job claims', () => {
    expect(check(ON, 'off')).toBe(1);
    expect(check(OFF, 'on', KEY)).toBe(1);
    expect(check(ON, 'on', '1x00000000000000000000BB')).toBe(1);
  });

  it('refuses an OFF export that still carries the site key, and a bundle without the wiring', () => {
    expect(check(`${OFF};var k="${KEY}";`, 'off', KEY)).toBe(1);
    expect(check('var nothing=1;', 'off')).toBe(1);
  });

  it('is a usage error without an expectation', () => {
    expect(check(OFF)).toBe(2);
  });
});
