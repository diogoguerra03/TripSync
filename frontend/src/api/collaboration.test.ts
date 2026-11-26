import { supabase } from '@/lib/supabase';

import {
  createInvitation,
  leaveTrip,
  removeMember,
  transferOwnership,
  listInvitations,
  listMembers,
  resendInvitation,
  revokeInvitation,
  type InvitationDto,
  type InviteeInput,
  type MemberDto,
} from './collaboration';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const auth = supabase.auth as unknown as { getSession: jest.Mock; signOut: jest.Mock };
const fetchMock = jest.fn();

const member: MemberDto = {
  userId: 'u1',
  displayName: 'Ana',
  role: 'OWNER',
  joinedAt: '2026-11-21T10:00:00Z',
};
const invitation: InvitationDto = {
  id: 'i1',
  tripId: 't1',
  inviteeType: 'EMAIL',
  inviteeEmail: 'bo@example.com',
  inviteeUsername: null,
  status: 'PENDING',
  createdAt: '2026-11-21T10:00:00Z',
  lastSentAt: '2026-11-21T10:00:00Z',
  expiresAt: '2026-11-28T10:00:00Z',
};

const userInvitation: InvitationDto = {
  ...invitation,
  id: 'i2',
  inviteeType: 'USER',
  inviteeEmail: null,
  inviteeUsername: 'bo.b',
};

const ok = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
  });
const call = (n = 0) => ({
  url: fetchMock.mock.calls[n][0] as string,
  init: fetchMock.mock.calls[n][1] as RequestInit,
});

/** A fetch that never answers, but rejects with an AbortError when its signal aborts. */
function hangUntilAborted(signal?: AbortSignal | null): Promise<Response> {
  return new Promise<Response>((_, reject) => {
    const onAbort = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort);
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  auth.getSession.mockResolvedValue({
    data: { session: { access_token: 'tok-1', user: { id: 'u1' } } },
    error: null,
  });
  auth.signOut.mockResolvedValue({ error: null });
});

describe('listMembers', () => {
  it('GETs /trips/{id}/members and unwraps items', async () => {
    fetchMock.mockResolvedValue(ok(200, { items: [member] }));
    await expect(listMembers('t1')).resolves.toEqual([member]);
    expect(call().url).toMatch(/\/api\/v1\/trips\/t1\/members$/);
    expect(call().init.method ?? 'GET').toBe('GET');
  });

  it('encodes the trip id', async () => {
    fetchMock.mockResolvedValue(ok(200, { items: [] }));
    await listMembers('a/b');
    expect(call().url).toMatch(/\/trips\/a%2Fb\/members$/);
  });

  it.each([
    { items: [{ ...member, role: 'ADMIN' }] },
    { items: [{ ...member, displayName: undefined }] },
    { items: [{ userId: 1 }] },
    { members: [] },
    { items: 'x' },
    null,
  ])('rejects %j as invalid_response', async (body) => {
    fetchMock.mockResolvedValue(ok(200, body));
    await expect(listMembers('t1')).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('refuses to send for another user than the stored session', async () => {
    await expect(listMembers('t1', undefined, 'someone-else')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('listInvitations', () => {
  it.each(['PENDING', 'ALL'] as const)(
    'GETs the %s list with the status in the query',
    async (status) => {
      fetchMock.mockResolvedValue(ok(200, { items: [invitation] }));
      await expect(listInvitations('t1', status)).resolves.toEqual([invitation]);
      expect(call().url).toMatch(new RegExp(`/api/v1/trips/t1/invitations\\?status=${status}$`));
    },
  );

  it.each([
    ['email-bound', invitation],
    ['user-bound', userInvitation],
    ['user-bound, no username', { ...userInvitation, inviteeUsername: null }],
  ])('accepts the shape: %s', async (_name, item) => {
    fetchMock.mockResolvedValue(ok(200, { items: [item] }));
    await expect(listInvitations('t1', 'ALL')).resolves.toEqual([item]);
  });

  it.each([
    { items: [{ ...invitation, inviteeType: undefined }] },
    { items: [{ ...invitation, inviteeType: 'PHONE' }] },
    { items: [{ ...invitation, inviteeEmail: null }] },
    { items: [{ ...invitation, inviteeUsername: 'bo.b' }] },
    { items: [{ ...invitation, inviteeUsername: undefined }] },
    { items: [{ ...userInvitation, inviteeEmail: 'bo@example.com' }] },
    { items: [{ ...userInvitation, inviteeEmail: undefined }] },
    { items: [{ ...userInvitation, inviteeUsername: 5 }] },
    { items: [{ ...userInvitation, inviteeUsername: undefined }] },
    { items: [{ ...invitation, status: 'WEIRD' }] },
    { items: [{ ...invitation, expiresAt: undefined }] },
    { items: [{ ...invitation, inviteeEmail: 5 }] },
    {},
  ])('rejects %j as invalid_response', async (body) => {
    fetchMock.mockResolvedValue(ok(200, body));
    await expect(listInvitations('t1', 'ALL')).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('refuses to send for another user than the stored session', async () => {
    await expect(listInvitations('t1', 'ALL', undefined, 'u2')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('createInvitation', () => {
  it('POSTs {email} and returns the invitation', async () => {
    fetchMock.mockResolvedValue(ok(201, invitation));
    await expect(
      createInvitation('t1', { email: 'bo@example.com' }, undefined, 'u1'),
    ).resolves.toEqual(invitation);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call().url).toMatch(/\/api\/v1\/trips\/t1\/invitations$/);
    expect(call().init.method).toBe('POST');
    expect(JSON.parse(call().init.body as string)).toEqual({ email: 'bo@example.com' });
  });

  it('POSTs {username} and returns the user-bound invitation', async () => {
    fetchMock.mockResolvedValue(ok(201, userInvitation));
    await expect(createInvitation('t1', { username: '@Bo.B' })).resolves.toEqual(userInvitation);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call().url).toMatch(/\/api\/v1\/trips\/t1\/invitations$/);
    // As typed: the server normalizes.
    expect(JSON.parse(call().init.body as string)).toEqual({ username: '@Bo.B' });
  });

  it('never puts two identities on the wire, whatever it is handed', async () => {
    fetchMock.mockResolvedValue(ok(201, userInvitation));
    const both = { email: 'bo@example.com', username: 'bo.b' } as unknown as InviteeInput;
    await createInvitation('t1', both);
    expect(Object.keys(JSON.parse(call().init.body as string))).toEqual(['username']);
  });

  it('rejects a 2xx that is not an invitation (the outcome is uncertain)', async () => {
    fetchMock.mockResolvedValue(ok(201, { id: 'x' }));
    await expect(createInvitation('t1', { email: 'bo@example.com' })).rejects.toMatchObject({
      kind: 'invalid_response',
    });
  });

  it('does not send for another user', async () => {
    await expect(
      createInvitation('t1', { email: 'bo@example.com' }, undefined, 'u2'),
    ).rejects.toMatchObject({ kind: 'session_changed' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('times out under the overall deadline', async () => {
    // Hangs until the client aborts it (as a real fetch does), so its own timer is not left pending.
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      hangUntilAborted(init.signal),
    );
    await expect(
      createInvitation('t1', { email: 'bo@example.com' }, undefined, undefined, 10),
    ).rejects.toMatchObject({ kind: 'timeout' });
  });
});

describe('revokeInvitation', () => {
  it('DELETEs the invitation and resolves on 204', async () => {
    fetchMock.mockResolvedValue(ok(204));
    await expect(revokeInvitation('t1', 'i1', undefined, 'u1')).resolves.toBeUndefined();
    expect(call().url).toMatch(/\/api\/v1\/trips\/t1\/invitations\/i1$/);
    expect(call().init.method).toBe('DELETE');
    expect(call().init.body).toBeUndefined();
  });

  it('does not send for another user', async () => {
    await expect(revokeInvitation('t1', 'i1', undefined, 'u2')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('resendInvitation', () => {
  it('POSTs to /resend without a body and returns the invitation', async () => {
    const resent = { ...invitation, lastSentAt: '2026-11-21T11:00:00Z' };
    fetchMock.mockResolvedValue(ok(200, resent));
    await expect(resendInvitation('t1', 'i1', undefined, 'u1')).resolves.toEqual(resent);
    expect(call().url).toMatch(/\/api\/v1\/trips\/t1\/invitations\/i1\/resend$/);
    expect(call().init.method).toBe('POST');
    expect(call().init.body).toBeUndefined();
  });

  it('rejects a malformed answer', async () => {
    fetchMock.mockResolvedValue(ok(200, { ...invitation, status: 'NOPE' }));
    await expect(resendInvitation('t1', 'i1')).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('surfaces the problem code and Retry-After of a 429', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ title: 'Too Many Requests', code: 'resend_cooldown' }), {
        status: 429,
        headers: { 'content-type': 'application/problem+json', 'retry-after': '30' },
      }),
    );
    await expect(resendInvitation('t1', 'i1')).rejects.toMatchObject({
      status: 429,
      code: 'resend_cooldown',
      retryAfterSeconds: 30,
    });
  });
});

describe('removeMember and leaveTrip', () => {
  it('DELETEs the member, bound to the signed-in user', async () => {
    fetchMock.mockResolvedValue(ok(204));
    await expect(removeMember('t1', 'u 2', undefined, 'u1')).resolves.toBeUndefined();
    expect(call().url).toMatch(/\/api\/v1\/trips\/t1\/members\/u%202$/);
    expect(call().init.method).toBe('DELETE');
  });

  it('POSTs leave with no body: the server knows who is leaving', async () => {
    fetchMock.mockResolvedValue(ok(204));
    await expect(leaveTrip('t1', undefined, 'u1')).resolves.toBeUndefined();
    expect(call().url).toMatch(/\/api\/v1\/trips\/t1\/leave$/);
    expect(call().init.method).toBe('POST');
    expect(call().init.body).toBeFalsy();
  });

  it('POSTs the transfer naming the member by user id only', async () => {
    fetchMock.mockResolvedValue(ok(204));
    await expect(transferOwnership('t1', 'u2', undefined, 'u1')).resolves.toBeUndefined();
    expect(call().url).toMatch(/\/api\/v1\/trips\/t1\/ownership$/);
    expect(call().init.method).toBe('POST');
    expect(JSON.parse(call().init.body as string)).toEqual({ userId: 'u2' });
  });

  it('sends nothing for another user than the stored session', async () => {
    await expect(removeMember('t1', 'u2', undefined, 'u9')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    await expect(leaveTrip('t1', undefined, 'u9')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
