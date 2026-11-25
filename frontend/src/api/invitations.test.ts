import { supabase } from '@/lib/supabase';

import {
  acceptInvitation,
  declineInvitation,
  getInvitation,
  isUuid,
  listMyInvitations,
  type InviteeInvitationDto,
} from './invitations';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const auth = supabase.auth as unknown as { getSession: jest.Mock; signOut: jest.Mock };
const fetchMock = jest.fn();

const ID = '3f2c1b4a-8d7e-4f6a-9b1c-2d3e4f5a6b7c';
const TRIP_ID = '11111111-2222-4333-8444-555555555555';

const full: InviteeInvitationDto = {
  id: ID,
  status: 'PENDING',
  createdAt: '2026-11-21T10:00:00Z',
  expiresAt: '2026-11-28T10:00:00Z',
  trip: {
    name: 'Spring in Lisbon',
    destinationCity: 'Lisbon',
    destinationCountry: 'PT',
    startDate: '2027-03-12',
    endDate: '2027-03-18',
  },
  invitedBy: { displayName: 'Ana' },
};
// What the backend sends for REVOKED: the trip and invitedBy keys are absent altogether.
const revoked = {
  id: ID,
  status: 'REVOKED',
  createdAt: full.createdAt,
  expiresAt: full.expiresAt,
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

describe('isUuid', () => {
  it.each([ID, ID.toUpperCase()])('accepts %s', (value) => expect(isUuid(value)).toBe(true));
  it.each(['', 't1', ID + 'x', `${ID}/accept`, '../trips', undefined, 5, null])(
    'rejects %p',
    (value) => expect(isUuid(value)).toBe(false),
  );
});

describe('listMyInvitations', () => {
  it('GETs /invitations with the user binding and unwraps items', async () => {
    fetchMock.mockResolvedValue(ok(200, { items: [full] }));
    await expect(listMyInvitations(undefined, 'u1')).resolves.toEqual([full]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call().url).toMatch(/\/api\/v1\/invitations$/);
    expect(call().init.method ?? 'GET').toBe('GET');
  });

  it('refuses to send for another user than the stored session', async () => {
    await expect(listMyInvitations(undefined, 'u2')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { items: [{ ...full, status: 'WEIRD' }] },
    { items: [{ ...full, id: 'not-a-uuid' }] },
    { items: [{ ...full, expiresAt: undefined }] },
    { items: [{ ...full, trip: { name: 'x' } }] },
    { items: [{ ...full, invitedBy: { displayName: 5 } }] },
    { items: [{ ...full, invitedBy: 'Ana' }] },
    { items: 'x' },
    { invitations: [] },
    null,
  ])('rejects %j as invalid_response', async (body) => {
    fetchMock.mockResolvedValue(ok(200, body));
    await expect(listMyInvitations()).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});

describe('getInvitation', () => {
  it('GETs /invitations/{id} and returns the full record', async () => {
    fetchMock.mockResolvedValue(ok(200, full));
    await expect(getInvitation(ID, undefined, 'u1')).resolves.toEqual(full);
    expect(call().url).toMatch(new RegExp(`/api/v1/invitations/${ID}$`));
  });

  it('accepts a REVOKED record without trip and invitedBy (the keys are absent)', async () => {
    fetchMock.mockResolvedValue(ok(200, revoked));
    const result = await getInvitation(ID);
    expect(result).toEqual(revoked);
    expect('trip' in result).toBe(false);
    expect('invitedBy' in result).toBe(false);
  });

  it('treats an explicit null like an absent key', async () => {
    fetchMock.mockResolvedValue(ok(200, { ...revoked, trip: null, invitedBy: null }));
    const result = await getInvitation(ID);
    expect(result.trip).toBeUndefined();
    expect(result.invitedBy).toBeUndefined();
  });

  it('keeps only the fields it knows', async () => {
    fetchMock.mockResolvedValue(ok(200, { ...full, inviteeEmail: 'secret@example.com' }));
    expect(await getInvitation(ID)).not.toHaveProperty('inviteeEmail');
  });

  it('drops owner-side identity fields should an answer ever carry them', async () => {
    fetchMock.mockResolvedValue(
      ok(200, {
        ...full,
        inviteeType: 'USER',
        inviteeEmail: null,
        inviteeUsername: 'bo.b',
        invitedBy: { displayName: 'Ana', username: 'ana' },
      }),
    );
    const result = await getInvitation(ID);
    expect(result).not.toHaveProperty('inviteeType');
    expect(result).not.toHaveProperty('inviteeUsername');
    expect(result.invitedBy).toEqual({ displayName: 'Ana' });
  });

  it('encodes the id', async () => {
    fetchMock.mockResolvedValue(ok(200, full));
    await getInvitation('a/b').catch(() => {});
    expect(call().url).toMatch(/\/invitations\/a%2Fb$/);
  });

  it.each([null, 'x', [], { ...full, status: 'GONE' }, { ...full, createdAt: 1 }])(
    'rejects %j as invalid_response',
    async (body) => {
      fetchMock.mockResolvedValue(ok(200, body));
      await expect(getInvitation(ID)).rejects.toMatchObject({ kind: 'invalid_response' });
    },
  );
});

describe('acceptInvitation', () => {
  it('POSTs without a body and returns {tripId, role}', async () => {
    fetchMock.mockResolvedValue(ok(200, { tripId: TRIP_ID, role: 'MEMBER' }));
    await expect(acceptInvitation(ID, undefined, 'u1')).resolves.toEqual({
      tripId: TRIP_ID,
      role: 'MEMBER',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call().url).toMatch(new RegExp(`/api/v1/invitations/${ID}/accept$`));
    expect(call().init.method).toBe('POST');
    expect(call().init.body).toBeUndefined();
  });

  it('returns the real role (an idempotent accept may report OWNER)', async () => {
    fetchMock.mockResolvedValue(ok(200, { tripId: TRIP_ID, role: 'OWNER' }));
    await expect(acceptInvitation(ID)).resolves.toMatchObject({ role: 'OWNER' });
  });

  it.each([
    { tripId: 't1', role: 'MEMBER' },
    { tripId: TRIP_ID, role: 'ADMIN' },
    { tripId: TRIP_ID },
    { role: 'MEMBER' },
    {},
    null,
  ])('rejects %j as invalid_response (the outcome is uncertain)', async (body) => {
    fetchMock.mockResolvedValue(ok(200, body));
    await expect(acceptInvitation(ID)).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('does not send for another user', async () => {
    await expect(acceptInvitation(ID, undefined, 'u2')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives up after its deadline with a timeout error', async () => {
    // Hangs until the client aborts it (as a real fetch does): otherwise `apiFetch` never leaves
    // `send` and its 15 s timer stays pending after the test.
    fetchMock.mockImplementation((_url: string, init: RequestInit) =>
      hangUntilAborted(init.signal),
    );
    await expect(acceptInvitation(ID, undefined, 'u1', 20)).rejects.toMatchObject({
      kind: 'timeout',
    });
  });

  it('carries the machine code and Retry-After of a refusal', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ title: 'Too Many Requests', code: 'verification_throttled' }), {
        status: 429,
        headers: { 'content-type': 'application/problem+json', 'retry-after': '7' },
      }),
    );
    await expect(acceptInvitation(ID)).rejects.toMatchObject({
      kind: 'http',
      status: 429,
      code: 'verification_throttled',
      retryAfterSeconds: 7,
    });
  });
});

describe('declineInvitation', () => {
  it('POSTs to /decline and resolves on 204 without reading a body', async () => {
    fetchMock.mockResolvedValue(ok(204));
    await expect(declineInvitation(ID, undefined, 'u1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call().url).toMatch(new RegExp(`/api/v1/invitations/${ID}/decline$`));
    expect(call().init.method).toBe('POST');
  });

  it('does not send for another user', async () => {
    await expect(declineInvitation(ID, undefined, 'u2')).rejects.toMatchObject({
      kind: 'session_changed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the code of a 410', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ title: 'Gone', code: 'invitation_expired' }), {
        status: 410,
        headers: { 'content-type': 'application/problem+json' },
      }),
    );
    await expect(declineInvitation(ID)).rejects.toMatchObject({
      status: 410,
      code: 'invitation_expired',
    });
  });
});
