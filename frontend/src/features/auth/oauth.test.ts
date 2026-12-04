import { supabase } from '@/lib/supabase';

import { NETWORK_MESSAGE, RATE_LIMIT_MESSAGE, TEMPORARY_PROBLEM_MESSAGE } from './AuthProvider';
import {
  completeOAuthSignIn,
  GOOGLE_CANCELLED_MESSAGE,
  GOOGLE_EXPIRED_MESSAGE,
  GOOGLE_FAILED_MESSAGE,
  readCallback,
} from './oauth';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { exchangeCodeForSession: jest.fn() } },
}));

const auth = supabase.auth as unknown as Record<string, jest.Mock>;

beforeEach(() => jest.resetAllMocks());

describe('readCallback', () => {
  it('reads a code', () => {
    expect(readCallback({ code: 'abc' })).toEqual({ kind: 'code', code: 'abc' });
    expect(readCallback({ code: ['abc', 'def'] })).toEqual({ kind: 'code', code: 'abc' });
  });

  it('reads nothing from a bare visit', () => {
    expect(readCallback({})).toEqual({ kind: 'empty' });
    expect(readCallback({ code: '' })).toEqual({ kind: 'empty' });
  });

  it.each([
    ['a cancellation', { error: 'access_denied' }, true, GOOGLE_CANCELLED_MESSAGE],
    [
      'a cancellation in the fragment',
      { '#': 'error=access_denied' },
      true,
      GOOGLE_CANCELLED_MESSAGE,
    ],
    [
      'a banned user',
      { error: 'access_denied', error_code: 'user_banned' },
      false,
      GOOGLE_FAILED_MESSAGE,
    ],
    [
      'an expired flow',
      { error: 'invalid_request', error_code: 'flow_state_expired' },
      false,
      GOOGLE_EXPIRED_MESSAGE,
    ],
    [
      'an error that also carries a code',
      { error: 'server_error', code: 'abc' },
      false,
      GOOGLE_FAILED_MESSAGE,
    ],
  ])('reads %s', (_name, params, cancelled, message) => {
    expect(readCallback(params)).toEqual({
      kind: 'failed',
      failure: { ok: false, cancelled, message },
    });
  });

  it('never passes on the provider text', () => {
    const read = readCallback({ error: 'server_error', error_description: '<b>call 555</b>' });
    expect(JSON.stringify(read)).not.toContain('555');
  });
});

describe('completeOAuthSignIn', () => {
  it('spends a code once, however often it is asked while running', async () => {
    let finish!: (value: unknown) => void;
    auth.exchangeCodeForSession.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const first = completeOAuthSignIn('once');
    const second = completeOAuthSignIn('once');
    expect(second).toBe(first);
    finish({ error: null });
    expect(await first).toEqual({ ok: true });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith('once');
  });

  it('treats a code already used for a sign-in as expired', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({ error: null });
    await completeOAuthSignIn('used');
    expect(await completeOAuthSignIn('used')).toMatchObject({ message: GOOGLE_EXPIRED_MESSAGE });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it('keeps the answer of a failed exchange', async () => {
    auth.exchangeCodeForSession.mockResolvedValue({
      error: { name: 'AuthApiError', status: 404, code: 'flow_state_not_found' },
    });
    await completeOAuthSignIn('failed');
    expect(await completeOAuthSignIn('failed')).toMatchObject({ message: GOOGLE_EXPIRED_MESSAGE });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ name: 'AuthPKCECodeVerifierMissingError', status: 400 }, GOOGLE_EXPIRED_MESSAGE],
    [{ name: 'AuthApiError', status: 400, code: 'bad_code_verifier' }, GOOGLE_EXPIRED_MESSAGE],
    [{ name: 'AuthApiError', status: 422, code: 'flow_state_expired' }, GOOGLE_EXPIRED_MESSAGE],
    [{ name: 'AuthApiError', status: 403, code: 'user_banned' }, GOOGLE_FAILED_MESSAGE],
    [{ name: 'AuthApiError', status: 429 }, RATE_LIMIT_MESSAGE],
    [{ name: 'AuthRetryableFetchError', status: 0 }, NETWORK_MESSAGE],
    [{ name: 'AuthApiError', status: 500 }, TEMPORARY_PROBLEM_MESSAGE],
  ])('maps %j', async (error, message) => {
    auth.exchangeCodeForSession.mockResolvedValue({ error });
    expect(await completeOAuthSignIn(`m-${JSON.stringify(error)}`)).toEqual({
      ok: false,
      cancelled: false,
      message,
    });
  });

  it('survives an unexpected throw', async () => {
    auth.exchangeCodeForSession.mockRejectedValue(new Error('boom'));
    expect(await completeOAuthSignIn('thrown')).toMatchObject({ message: NETWORK_MESSAGE });
  });
});
