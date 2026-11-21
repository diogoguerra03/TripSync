import { isDefinitiveSessionError, isNetworkAuthError } from './sessionErrors';

describe('session error classification', () => {
  it.each([
    [{ name: 'AuthApiError', status: 400, code: 'refresh_token_not_found' }],
    [{ name: 'AuthApiError', status: 400, code: 'refresh_token_already_used' }],
    [{ name: 'AuthApiError', status: 401 }],
    [{ name: 'AuthApiError', status: 403, code: 'session_not_found' }],
    [{ name: 'AuthSessionMissingError', status: 400 }],
  ])('%j is a definitive rejection', (error) => {
    expect(isDefinitiveSessionError(error)).toBe(true);
    expect(isNetworkAuthError(error)).toBe(false);
  });

  it.each([
    [{ name: 'AuthRetryableFetchError', status: 0 }],
    [{ name: 'AuthRetryableFetchError', status: 503 }],
    [{ name: 'AuthApiError', status: 429 }],
    [{ name: 'AuthApiError', status: 500 }],
    [{ name: 'AuthUnknownError', status: undefined }],
    [{ name: 'AuthRefreshDiscardedError', status: 409 }],
    [new Error('anything')],
    [null],
    [undefined],
    ['text'],
  ])('%j never ends the session', (error) => {
    expect(isDefinitiveSessionError(error)).toBe(false);
  });

  it('recognises transport failures', () => {
    expect(isNetworkAuthError({ name: 'AuthRetryableFetchError', status: 0 })).toBe(true);
    expect(isNetworkAuthError({ name: 'AuthUnknownError', status: 0 })).toBe(true);
    expect(isNetworkAuthError({ name: 'AuthApiError', status: 400 })).toBe(false);
    expect(isNetworkAuthError(null)).toBe(false);
  });
});
