import { resolveApiUrl } from './config';

describe('resolveApiUrl', () => {
  it('falls back to the local backend only outside production', () => {
    expect(resolveApiUrl(undefined, false, 'http://localhost:8080')).toBe('http://localhost:8080');
    expect(resolveApiUrl('  ', false, 'http://localhost:8080')).toBe('http://localhost:8080');
    expect(() => resolveApiUrl(undefined, false)).toThrow(/not set/);
  });

  it('refuses a missing value in production instead of using localhost', () => {
    expect(() => resolveApiUrl(undefined, true)).toThrow(/EXPO_PUBLIC_API_URL is not set/);
    expect(() => resolveApiUrl(undefined, true, 'http://localhost:8080')).toThrow(/not set/);
    expect(() => resolveApiUrl('', true)).toThrow(/not set/);
  });

  it('accepts an https origin in production and trims trailing slashes', () => {
    expect(resolveApiUrl('https://api.example.com', true)).toBe('https://api.example.com');
    expect(resolveApiUrl(' https://api.example.com:8443// ', true)).toBe(
      'https://api.example.com:8443',
    );
  });

  it.each([
    'http://api.example.com',
    'https://localhost',
    'https://localhost:8443',
    'https://app.localhost',
    'https://127.0.0.1',
    'https://0.0.0.0',
    'https://[::1]',
    'ftp://api.example.com',
    'api.example.com',
    'https://user:pw@api.example.com',
    'https://api.example.com?x=1',
    'https://api.example.com#x',
  ])('refuses %s in production', (value) => {
    expect(() => resolveApiUrl(value, true)).toThrow(/EXPO_PUBLIC_API_URL/);
  });

  it('allows http and localhost for development', () => {
    expect(resolveApiUrl('http://192.168.1.20:8080', false)).toBe('http://192.168.1.20:8080');
    expect(resolveApiUrl('http://localhost:8080/', false)).toBe('http://localhost:8080');
  });

  it('never echoes the value in its messages', () => {
    for (const bad of ['http://secret-host.example.com', 'https://user:topsecret@h.example.com']) {
      try {
        resolveApiUrl(bad, true);
        throw new Error('expected a throw');
      } catch (e) {
        expect(String((e as Error).message)).not.toMatch(/secret/);
      }
    }
  });
});
