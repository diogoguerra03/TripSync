import { CAPTCHA_REJECTED_MESSAGE } from '@/features/auth/AuthProvider';
import { supabase } from '@/lib/supabase';
import { verifyClient } from '@/lib/supabase/verify';

import {
  changePassword,
  CHANGE_UNCERTAIN_MESSAGE,
  CODE_INVALID_MESSAGE,
  CODE_SENT_MESSAGE,
  INVALID_CURRENT_MESSAGE,
  loadPasswordAccount,
  SAME_AS_CURRENT_MESSAGE,
  SESSION_ENDED_MESSAGE,
} from './changePassword';

const mockAuth = {
  getUser: jest.fn(),
  updateUser: jest.fn(),
  reauthenticate: jest.fn(),
  signOut: jest.fn(),
};
const mockVerify = { signInWithPassword: jest.fn(), signOut: jest.fn() };

jest.mock('@/lib/supabase', () => ({
  get supabase() {
    return { auth: mockAuth };
  },
}));
jest.mock('@/lib/supabase/verify', () => ({
  verifyClient: () => ({ auth: mockVerify }),
}));

const input = { email: 'ana@example.com', current: 'Old-pass-1', next: 'New-pass-2' };

beforeEach(() => {
  jest.resetAllMocks();
  mockVerify.signInWithPassword.mockResolvedValue({ error: null });
  mockVerify.signOut.mockResolvedValue({ error: null });
  mockAuth.updateUser.mockResolvedValue({ error: null });
  mockAuth.signOut.mockResolvedValue({ error: null });
});

describe('loadPasswordAccount', () => {
  it('a password account is recognised by its email identity', async () => {
    mockAuth.getUser.mockResolvedValue({
      data: {
        user: {
          email: 'ana@example.com',
          identities: [{ provider: 'email' }, { provider: 'google' }],
        },
      },
      error: null,
    });
    expect(await loadPasswordAccount()).toEqual({ kind: 'password', email: 'ana@example.com' });
  });

  it('a Google-only account has no password to change', async () => {
    mockAuth.getUser.mockResolvedValue({
      data: { user: { email: 'ana@example.com', identities: [{ provider: 'google' }] } },
      error: null,
    });
    expect(await loadPasswordAccount()).toEqual({ kind: 'provider' });
  });

  it('a failure is reported, never taken for a provider account', async () => {
    mockAuth.getUser.mockResolvedValue({
      data: { user: null },
      error: { name: 'AuthSessionMissingError' },
    });
    expect(await loadPasswordAccount()).toEqual({ kind: 'failed', message: SESSION_ENDED_MESSAGE });
    mockAuth.getUser.mockRejectedValue(new Error('offline'));
    expect((await loadPasswordAccount()).kind).toBe('failed');
  });
});

describe('changePassword', () => {
  it('checks the current password on a throwaway client, updates, then signs the others out', async () => {
    const result = await changePassword(input);
    expect(result).toEqual({ ok: true, others: 'signedOut' });
    expect(mockVerify.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@example.com',
      password: 'Old-pass-1',
    });
    expect(mockAuth.updateUser).toHaveBeenCalledWith({
      password: 'New-pass-2',
      current_password: 'Old-pass-1',
    });
    expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: 'others' });
    expect(mockAuth.signOut).not.toHaveBeenCalledWith({ scope: 'global' });
    // The check never touches the app's own client for credentials.
    expect(mockAuth.getUser).not.toHaveBeenCalled();
    expect(verifyClient).toBeDefined();
  });

  it('a wrong current password stops before any update', async () => {
    mockVerify.signInWithPassword.mockResolvedValue({
      error: { code: 'invalid_credentials', status: 400 },
    });
    expect(await changePassword(input)).toEqual({
      ok: false,
      message: INVALID_CURRENT_MESSAGE,
      field: 'current',
    });
    expect(mockAuth.updateUser).not.toHaveBeenCalled();
  });

  it('refuses the current password as the new one without any request', async () => {
    expect(await changePassword({ ...input, next: input.current })).toEqual({
      ok: false,
      message: SAME_AS_CURRENT_MESSAGE,
      field: 'password',
    });
    expect(mockVerify.signInWithPassword).not.toHaveBeenCalled();
  });

  it('maps same_password and weak_password from the server', async () => {
    mockAuth.updateUser.mockResolvedValue({ error: { code: 'same_password', status: 422 } });
    expect(await changePassword(input)).toMatchObject({
      ok: false,
      field: 'password',
      message: SAME_AS_CURRENT_MESSAGE,
    });
    mockAuth.updateUser.mockResolvedValue({ error: { code: 'weak_password', status: 422 } });
    expect(await changePassword(input)).toMatchObject({ ok: false, field: 'password' });
  });

  it('asks for an emailed code when Supabase requires reauthentication, then sends it as the nonce', async () => {
    mockAuth.updateUser.mockResolvedValueOnce({
      error: { code: 'reauthentication_needed', status: 400 },
    });
    mockAuth.reauthenticate.mockResolvedValue({ error: null });
    expect(await changePassword(input)).toEqual({
      ok: false,
      message: CODE_SENT_MESSAGE,
      needsCode: true,
    });
    expect(mockAuth.reauthenticate).toHaveBeenCalledTimes(1);

    mockVerify.signInWithPassword.mockClear();
    const done = await changePassword({ ...input, code: '123456' });
    expect(done).toEqual({ ok: true, others: 'signedOut' });
    expect(mockAuth.updateUser).toHaveBeenLastCalledWith({
      password: 'New-pass-2',
      current_password: 'Old-pass-1',
      nonce: '123456',
    });
    expect(mockVerify.signInWithPassword).not.toHaveBeenCalled(); // already proven once
  });

  it('a wrong code keeps the code step', async () => {
    mockAuth.updateUser.mockResolvedValue({
      error: { code: 'reauthentication_not_valid', status: 422 },
    });
    expect(await changePassword({ ...input, code: '000000' })).toEqual({
      ok: false,
      message: CODE_INVALID_MESSAGE,
      field: 'code',
      needsCode: true,
    });
  });

  it('an ended session, a rate limit and a network failure each have their own answer', async () => {
    mockAuth.updateUser.mockResolvedValue({
      error: { name: 'AuthSessionMissingError', status: 400 },
    });
    expect(await changePassword(input)).toMatchObject({
      ok: false,
      ended: true,
      message: SESSION_ENDED_MESSAGE,
    });
    mockAuth.updateUser.mockResolvedValue({
      error: { status: 429, code: 'over_request_rate_limit' },
    });
    expect(await changePassword(input)).toMatchObject({
      ok: false,
      message: expect.stringMatching(/Too many/),
    });
    mockAuth.updateUser.mockResolvedValue({
      error: { status: 502, name: 'AuthRetryableFetchError' },
    });
    expect(await changePassword(input)).toMatchObject({
      ok: false,
      message: CHANGE_UNCERTAIN_MESSAGE,
    });
    mockAuth.updateUser.mockRejectedValue(new Error('boom'));
    expect(await changePassword(input)).toMatchObject({
      ok: false,
      message: CHANGE_UNCERTAIN_MESSAGE,
    });
  });

  it('a successful change whose other-session sign-out fails says so', async () => {
    mockAuth.signOut.mockResolvedValue({ error: { status: 500 } });
    expect(await changePassword(input)).toEqual({ ok: true, others: 'unconfirmed' });
  });

  it('never logs a password, a code or a token', async () => {
    const spies = (['log', 'warn', 'error', 'info'] as const).map((m) =>
      jest.spyOn(console, m).mockImplementation(),
    );
    mockAuth.updateUser.mockResolvedValue({ error: { status: 500 } });
    await changePassword({ ...input, code: '654321' });
    for (const spy of spies) {
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/Old-pass-1|New-pass-2|654321/);
      spy.mockRestore();
    }
  });

  it('is never asked to use a TripSync endpoint: only Supabase calls are made', async () => {
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('no network in tests'));
    await changePassword(input);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(supabase).toBeDefined();
  });
});

describe('changePassword: security-check token (CAPTCHA)', () => {
  it('gives the current-password check its own token and never forwards it to the update', async () => {
    await changePassword({ ...input, captchaToken: 'tok-1' });
    expect(mockVerify.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@example.com',
      password: 'Old-pass-1',
      options: { captchaToken: 'tok-1' },
    });
    const [attrs] = mockAuth.updateUser.mock.calls[0];
    expect(JSON.stringify(attrs)).not.toContain('tok-1');
    expect(JSON.stringify(mockAuth.reauthenticate.mock.calls)).not.toContain('tok-1');
  });

  it('sends no options at all when there is no token (the challenge is off)', async () => {
    await changePassword(input);
    expect(mockVerify.signInWithPassword).toHaveBeenCalledWith({
      email: 'ana@example.com',
      password: 'Old-pass-1',
    });
  });

  it('the code step makes no sign-in request, so a token is neither needed nor used', async () => {
    await changePassword({ ...input, code: '123456', captchaToken: 'tok-1' });
    expect(mockVerify.signInWithPassword).not.toHaveBeenCalled();
  });

  it('a token refused by Supabase is reported as such, not as a wrong password, and nothing is updated', async () => {
    mockVerify.signInWithPassword.mockResolvedValue({
      error: { code: 'captcha_failed', status: 400 },
    });
    const result = await changePassword({ ...input, captchaToken: 'tok-1' });
    expect(result).toEqual({ ok: false, message: CAPTCHA_REJECTED_MESSAGE });
    expect(mockAuth.updateUser).not.toHaveBeenCalled();
  });
});

describe('changePassword: reauthentication and server-side checks', () => {
  it('a code that expired before use asks for a fresh one instead of looping', async () => {
    // Supabase answers a spent or stale nonce with reauthentication_needed again (or _not_valid).
    mockAuth.updateUser.mockResolvedValueOnce({
      error: { code: 'reauthentication_needed', status: 400 },
    });
    mockAuth.reauthenticate.mockResolvedValue({ error: null });
    expect(await changePassword({ ...input, code: '123456' })).toEqual({
      ok: false,
      message: CODE_SENT_MESSAGE,
      needsCode: true,
    });
    expect(mockAuth.reauthenticate).toHaveBeenCalledTimes(1);
    expect(mockVerify.signInWithPassword).not.toHaveBeenCalled();
    expect(mockAuth.signOut).not.toHaveBeenCalled(); // nothing changed: no other session is touched
  });

  it('a code that could not be sent says so and does not claim one was sent', async () => {
    mockAuth.updateUser.mockResolvedValueOnce({
      error: { code: 'reauthentication_needed', status: 400 },
    });
    mockAuth.reauthenticate.mockResolvedValue({
      error: { code: 'unexpected_failure', status: 500 },
    });
    const result = await changePassword(input);
    expect(result).toMatchObject({ ok: false });
    expect(result).not.toMatchObject({ message: CODE_SENT_MESSAGE });
  });

  it('a current password refused by Supabase itself is shown on its field', async () => {
    for (const code of ['current_password_mismatch', 'current_password_required']) {
      mockAuth.updateUser.mockResolvedValueOnce({ error: { code, status: 422 } });
      expect(await changePassword(input)).toEqual({
        ok: false,
        message: INVALID_CURRENT_MESSAGE,
        field: 'current',
      });
    }
    expect(mockAuth.signOut).not.toHaveBeenCalled();
  });

  it('only the password, the current password and the code are ever sent: no email, identity or metadata', async () => {
    await changePassword(input);
    await changePassword({ ...input, code: '123456' });
    for (const [attrs] of mockAuth.updateUser.mock.calls) {
      expect(Object.keys(attrs).sort()).toEqual(
        expect.arrayContaining(['current_password', 'password']),
      );
      expect(Object.keys(attrs)).not.toEqual(expect.arrayContaining(['email']));
      expect(Object.keys(attrs)).not.toEqual(expect.arrayContaining(['data']));
      expect(Object.keys(attrs)).not.toEqual(expect.arrayContaining(['phone']));
    }
  });
});
