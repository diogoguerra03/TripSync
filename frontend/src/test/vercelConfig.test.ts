/**
 * Static-hosting contract of the web export (Vercel): which paths fall back to the single-page app and which must stay
 * a real 404. Vercel serves an existing file first and only then applies the rewrites, so a rewrite that matches a
 * missing asset would answer 200 with HTML where the browser expects a script or an image.
 */
const fs = jest.requireActual('node:fs');
const path = jest.requireActual('node:path');

declare const __dirname: string;

type Rewrite = { source: string; destination: string };
const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../../vercel.json'), 'utf8')) as {
  buildCommand: string;
  outputDirectory: string;
  rewrites: Rewrite[];
  headers: { source: string; headers: { key: string; value: string }[] }[];
};

const rewritten = (p: string) =>
  config.rewrites.some(
    (r) => new RegExp(`^${r.source}$`).test(p) && r.destination === '/index.html',
  );

describe('vercel.json', () => {
  it('builds the static Expo web export into dist, after checking the public configuration', () => {
    expect(config.outputDirectory).toBe('dist');
    expect(config.buildCommand).toMatch(
      /^node scripts\/check-public-env\.mjs && npx expo export --platform web$/,
    );
  });

  it.each([
    '/',
    '/login',
    '/register',
    '/check-email',
    '/forgot-password',
    '/reset-password',
    '/auth/callback',
    '/invitations/0b7d3d1e-6c5a-4b7e-9d9b-7f3a1d2c4e5f',
    '/trips/new',
    '/trips/0b7d3d1e-6c5a-4b7e-9d9b-7f3a1d2c4e5f',
    '/trips/0b7d3d1e-6c5a-4b7e-9d9b-7f3a1d2c4e5f/itinerary',
    '/profile',
  ])('falls back to the app for the client route %s (refresh and deep links)', (route) => {
    expect(rewritten(route)).toBe(true);
  });

  it.each([
    '/_expo/static/js/web/entry-abc.js',
    '/_expo/static/js/web/missing.js',
    '/assets/assets/icon.png',
    '/assets/missing.png',
    '/maplibre-gl/maplibre-gl.js',
    '/maplibre-gl/missing.js',
    '/favicon.ico',
    '/robots.txt',
    '/map-worker.js',
    '/something.json',
  ])('does not hide the missing or real file %s behind index.html', (file) => {
    expect(rewritten(file)).toBe(false);
  });

  it('sends only safe static security headers (no CSP yet: see README, CSP readiness)', () => {
    const all = config.headers.flatMap((h) => h.headers);
    const names = all.map((h) => h.key).sort();
    expect(names).toEqual([
      'Permissions-Policy',
      'Referrer-Policy',
      'X-Content-Type-Options',
      'X-Frame-Options',
    ]);
    expect(all.find((h) => h.key === 'X-Frame-Options')?.value).toBe('DENY');
    expect(all.find((h) => h.key === 'X-Content-Type-Options')?.value).toBe('nosniff');
  });

  it('keeps the backend out of Vercel: no proxy rewrite and no function configuration', () => {
    expect(config.rewrites.every((r) => r.destination === '/index.html')).toBe(true);
    expect(Object.keys(config)).not.toContain('functions');
  });
});
