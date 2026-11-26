import { ApiError, apiFetch } from './client';
import { withDeadline } from './deadline';

/** A member as the backend returns it. No email: members only learn each other's display name. */
export type MemberDto = {
  userId: string;
  displayName: string;
  role: 'OWNER' | 'MEMBER';
  /** UTC instant. */
  joinedAt: string;
};

/** The effective status: a pending invitation past its expiry already arrives as EXPIRED. */
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED' | 'EXPIRED';
/** What the owner's list can show: only open invitations, or every one. */
export type InvitationFilter = 'PENDING' | 'ALL';

/**
 * Who an invitation is for: exactly one identity. A user-bound invitation never carries an email;
 * `inviteeUsername` (without `@`) is for display only and is null if that user has none.
 */
type InviteeIdentity =
  | { inviteeType: 'EMAIL'; inviteeEmail: string; inviteeUsername: null }
  | { inviteeType: 'USER'; inviteeEmail: null; inviteeUsername: string | null };

export type InvitationDto = InviteeIdentity & {
  id: string;
  tripId: string;
  status: InvitationStatus;
  /** UTC instants. */
  createdAt: string;
  lastSentAt: string;
  expiresAt: string;
};

/** Who a new invitation is for: exactly one identity, as the server requires. */
export type InviteeInput =
  { email: string; username?: never } | { username: string; email?: never };

const ROLES: readonly string[] = ['OWNER', 'MEMBER'];
const STATUSES: readonly string[] = ['PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED'];

/** A 2xx answer that is not what was expected: the server may well have acted on the request. */
function unreadable(): ApiError {
  return new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
}

function isMemberDto(value: unknown): value is MemberDto {
  if (typeof value !== 'object' || value === null) return false;
  const m = value as Record<string, unknown>;
  return (
    typeof m.userId === 'string' &&
    typeof m.displayName === 'string' &&
    typeof m.role === 'string' &&
    ROLES.includes(m.role) &&
    typeof m.joinedAt === 'string'
  );
}

/** The two shapes the server sends; anything mixed is refused rather than shown. */
function hasInviteeIdentity(i: Record<string, unknown>): boolean {
  if (i.inviteeType === 'EMAIL') {
    return typeof i.inviteeEmail === 'string' && i.inviteeUsername === null;
  }
  if (i.inviteeType === 'USER') {
    return (
      i.inviteeEmail === null &&
      (i.inviteeUsername === null || typeof i.inviteeUsername === 'string')
    );
  }
  return false;
}

function isInvitationDto(value: unknown): value is InvitationDto {
  if (typeof value !== 'object' || value === null) return false;
  const i = value as Record<string, unknown>;
  return (
    typeof i.id === 'string' &&
    typeof i.tripId === 'string' &&
    hasInviteeIdentity(i) &&
    typeof i.status === 'string' &&
    STATUSES.includes(i.status) &&
    typeof i.createdAt === 'string' &&
    typeof i.lastSentAt === 'string' &&
    typeof i.expiresAt === 'string'
  );
}

function asInvitation(value: unknown): InvitationDto {
  if (!isInvitationDto(value)) throw unreadable();
  return value;
}

function itemsOf(body: unknown): unknown[] {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) throw unreadable();
  return items;
}

const tripPath = (tripId: string) => `/trips/${encodeURIComponent(tripId)}`;
const invitationPath = (tripId: string, invitationId: string) =>
  `${tripPath(tripId)}/invitations/${encodeURIComponent(invitationId)}`;

/** Same bound as the trip writes: from the call until it settles (see `withDeadline`). */
export const INVITATION_WRITE_DEADLINE_MS = 20_000;

/** GET /trips/{id}/members: owner first, at most 50, readable by every member. */
export async function listMembers(
  tripId: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<MemberDto[]> {
  const body = await apiFetch<unknown>(`${tripPath(tripId)}/members`, { signal, expectUserId });
  return itemsOf(body).map((item) => {
    if (!isMemberDto(item)) throw unreadable();
    return item;
  });
}

/** DELETE /trips/{id}/members/{userId}: 204. Owner only; the owner's own row is refused (409). */
export async function removeMember(
  tripId: string,
  memberId: string,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = INVITATION_WRITE_DEADLINE_MS,
): Promise<void> {
  await withDeadline(
    (s) =>
      apiFetch<unknown>(`${tripPath(tripId)}/members/${encodeURIComponent(memberId)}`, {
        method: 'DELETE',
        signal: s,
        expectUserId,
      }),
    signal,
    deadlineMs,
  );
}

/** POST /trips/{id}/leave: 204. The server takes who leaves from the session, never from us. */
export async function leaveTrip(
  tripId: string,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = INVITATION_WRITE_DEADLINE_MS,
): Promise<void> {
  await withDeadline(
    (s) =>
      apiFetch<unknown>(`${tripPath(tripId)}/leave`, { method: 'POST', signal: s, expectUserId }),
    signal,
    deadlineMs,
  );
}

/**
 * POST /trips/{id}/ownership: 204. Owner only: the member becomes the owner and the caller a
 * member. The target is named by the user id of their membership and nothing else.
 */
export async function transferOwnership(
  tripId: string,
  memberId: string,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = INVITATION_WRITE_DEADLINE_MS,
): Promise<void> {
  await withDeadline(
    (s) =>
      apiFetch<unknown>(`${tripPath(tripId)}/ownership`, {
        method: 'POST',
        json: { userId: memberId },
        signal: s,
        expectUserId,
      }),
    signal,
    deadlineMs,
  );
}

/** GET /trips/{id}/invitations?status=PENDING|ALL: owner only, newest first, ALL capped at 100. */
export async function listInvitations(
  tripId: string,
  status: InvitationFilter,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<InvitationDto[]> {
  const body = await apiFetch<unknown>(`${tripPath(tripId)}/invitations?status=${status}`, {
    signal,
    expectUserId,
  });
  return itemsOf(body).map(asInvitation);
}

/**
 * POST /trips/{id}/invitations. Never retried here or by the caller: a lost answer may still have
 * created the invitation (the server then answers 409 already_pending to a second attempt).
 */
export async function createInvitation(
  tripId: string,
  invitee: InviteeInput,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = INVITATION_WRITE_DEADLINE_MS,
): Promise<InvitationDto> {
  return asInvitation(
    await withDeadline(
      (s) =>
        apiFetch<unknown>(`${tripPath(tripId)}/invitations`, {
          method: 'POST',
          // Built key by key: only one identity can ever be on the wire.
          json:
            invitee.username !== undefined
              ? { username: invitee.username }
              : { email: invitee.email },
          signal: s,
          expectUserId,
        }),
      signal,
      deadlineMs,
    ),
  );
}

/** DELETE /trips/{id}/invitations/{invitationId}: 204, also when it was revoked already. */
export async function revokeInvitation(
  tripId: string,
  invitationId: string,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = INVITATION_WRITE_DEADLINE_MS,
): Promise<void> {
  await withDeadline(
    (s) =>
      apiFetch<unknown>(invitationPath(tripId, invitationId), {
        method: 'DELETE',
        signal: s,
        expectUserId,
      }),
    signal,
    deadlineMs,
  );
}

/** POST /trips/{id}/invitations/{invitationId}/resend (no body): 200 with the new lastSentAt. */
export async function resendInvitation(
  tripId: string,
  invitationId: string,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = INVITATION_WRITE_DEADLINE_MS,
): Promise<InvitationDto> {
  return asInvitation(
    await withDeadline(
      (s) =>
        apiFetch<unknown>(`${invitationPath(tripId, invitationId)}/resend`, {
          method: 'POST',
          signal: s,
          expectUserId,
        }),
      signal,
      deadlineMs,
    ),
  );
}
