import { readTurnstileConfig } from './config';

const KEY = '0x4AAAAAAAExampleSiteKey1';

describe('readTurnstileConfig', () => {
  it('is off unless explicitly enabled, whatever the site key says', () => {
    expect(readTurnstileConfig(undefined, KEY)).toEqual({ mode: 'off' });
    expect(readTurnstileConfig('', KEY)).toEqual({ mode: 'off' });
    expect(readTurnstileConfig('false', KEY)).toEqual({ mode: 'off' });
    expect(readTurnstileConfig('1', KEY)).toEqual({ mode: 'off' });
    expect(readTurnstileConfig(undefined, undefined)).toEqual({ mode: 'off' });
  });

  it('is on with the flag and a plausible site key', () => {
    expect(readTurnstileConfig('true', KEY)).toEqual({ mode: 'on', siteKey: KEY });
    expect(readTurnstileConfig(' TRUE ', ` ${KEY} `)).toEqual({ mode: 'on', siteKey: KEY });
    // Cloudflare's official always-pass test key.
    expect(readTurnstileConfig('true', '1x00000000000000000000AA')).toMatchObject({ mode: 'on' });
  });

  it('is misconfigured, never silently off, when enabled without a usable key', () => {
    expect(readTurnstileConfig('true', undefined)).toEqual({ mode: 'misconfigured' });
    expect(readTurnstileConfig('true', '')).toEqual({ mode: 'misconfigured' });
    expect(readTurnstileConfig('true', 'short')).toEqual({ mode: 'misconfigured' });
    expect(readTurnstileConfig('true', 'has spaces in the key value')).toEqual({
      mode: 'misconfigured',
    });
  });

  it('refuses something shaped like a secret key', () => {
    expect(readTurnstileConfig('true', '0x4' + 'A'.repeat(40))).toEqual({ mode: 'misconfigured' });
  });
});
