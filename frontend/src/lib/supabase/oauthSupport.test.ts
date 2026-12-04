import { Platform } from 'react-native';

import { canUseOAuthRedirect } from './oauthSupport';
import { createMemoryStorage, withoutProviderTokens } from './storageAdapters';

describe('canUseOAuthRedirect', () => {
  const originalCrypto = globalThis.crypto;
  const setCrypto = (value: unknown) =>
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value });
  const setSecure = (value: boolean | undefined) =>
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value });

  const originalStorage = window.localStorage;
  const setStorage = (value: unknown) =>
    Object.defineProperty(window, 'localStorage', { configurable: true, value });

  beforeEach(() => {
    setStorage({ setItem: () => {}, removeItem: () => {} });
    setCrypto({ subtle: {} });
    setSecure(true);
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => {
    setCrypto(originalCrypto);
    setSecure(undefined);
    setStorage(originalStorage);
  });

  it('is off on native', () => {
    expect(canUseOAuthRedirect()).toBe(false);
  });

  it('is on in a secure browser with WebCrypto', () => {
    jest.replaceProperty(Platform, 'OS', 'web');
    expect(canUseOAuthRedirect()).toBe(true);
  });

  it.each([
    ['an insecure context', () => setSecure(false)],
    ['no WebCrypto', () => setCrypto({})],
    [
      'storage that refuses writes',
      () =>
        setStorage({
          setItem: () => {
            throw new Error('quota');
          },
        }),
    ],
    ['no storage', () => setStorage(undefined)],
  ])('is off with %s', (_name, arrange) => {
    jest.replaceProperty(Platform, 'OS', 'web');
    arrange();
    expect(canUseOAuthRedirect()).toBe(false);
  });
});

describe('withoutProviderTokens', () => {
  const setup = () => {
    const inner = createMemoryStorage();
    return { inner, storage: withoutProviderTokens(inner) };
  };

  it("drops the provider's tokens and keeps the rest of the session", async () => {
    const { inner, storage } = setup();
    await storage.setItem(
      'k',
      JSON.stringify({ access_token: 'a', provider_token: 'p', provider_refresh_token: 'r' }),
    );
    expect(await inner.getItem('k')).toBe(JSON.stringify({ access_token: 'a' }));
  });

  it.each(['"verifier/recovery"', 'not json', 'null', '["a"]', '{"access_token": "a"}'])(
    'stores %p exactly as given',
    async (value) => {
      const { storage } = setup();
      await storage.setItem('k', value);
      expect(await storage.getItem('k')).toBe(value);
      await storage.removeItem('k');
      expect(await storage.getItem('k')).toBeNull();
    },
  );
});
