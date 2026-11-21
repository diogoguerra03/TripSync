import { readSupabaseConfig } from './config';

describe('readSupabaseConfig', () => {
  it('accepts a real-looking URL and key', () => {
    expect(readSupabaseConfig(' https://abc.supabase.co ', 'sb_publishable_xyz')).toEqual({
      url: 'https://abc.supabase.co',
      key: 'sb_publishable_xyz',
    });
  });

  it.each([undefined, '', '   ', 'your_supabase_url', 'not a url', 'ftp://x.y'])(
    'rejects url %p',
    (url) => {
      expect(() => readSupabaseConfig(url, 'sb_publishable_xyz')).toThrow(
        /EXPO_PUBLIC_SUPABASE_URL/,
      );
    },
  );

  it.each([undefined, '', 'sb_publishable...', 'your_key'])('rejects key %p', (key) => {
    expect(() => readSupabaseConfig('https://abc.supabase.co', key)).toThrow(
      /EXPO_PUBLIC_SUPABASE_ANON_KEY/,
    );
  });

  it('never echoes the configured values in the error', () => {
    try {
      readSupabaseConfig('https://secret-host.example', '');
    } catch (e) {
      expect((e as Error).message).not.toContain('secret-host');
    }
    expect.hasAssertions();
  });
});
