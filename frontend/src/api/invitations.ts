import { ApiError, apiFetch } from './client';
import type { InvitationStatus } from './collaboration';
import { withDeadline } from './deadline';

/**
 * The invitee's side of invitations (GET /invitations, GET /invitations/{id}, accept, decline).
 * The owner's side lives in `collaboration.ts`. The backend answers both reads with the same
 * record (`InviteeInvitationResponse`); the list only holds PENDING, unexpired invitations.
 */

/** The private preview of the trip. Omitted entirely for a REVOKED invitation. */
export type InviteeTripDto = {
  name: string;
  destinationCity: string;
  /** ISO country code. */
  destinationCountry: string;
  /** `yyyy-MM-dd`. */
  startDate: string;
  endDate: string;
};

export type InviteeInvitationDto = {
  id: string;
  /** The effective status: a pending invitation past its expiry already arrives as EXPIRED. */
  status: InvitationStatus;
  /** UTC instants. */
  createdAt: string;
  expiresAt: string;
  /** Absent for a REVOKED invitation (the keys are not sent at all). */
  trip?: InviteeTripDto;
  invitedBy?: { displayName: string };
};

export type InvitationRole = 'OWNER' | 'MEMBER';

/** The answer to accepting: the trip that was joined and the caller's real role in it. */
export type AcceptedInvitationDto = { tripId: string; role: InvitationRole };

const STATUSES: readonly string[] = ['PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED'];
const ROLES: readonly string[] = ['OWNER', 'MEMBER'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `value` has the shape of a UUID (the only ids the backend accepts in these paths). */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

/** A 2xx answer that is not what was expected: the server may well have acted on the request. */
function unreadable(): ApiError {
  return new ApiError('invalid_response', 0, 'The server sent an unreadable response.');
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function isTripDto(value: unknown): value is InviteeTripDto {
  if (!isObject(value)) return false;
  return (
    typeof value.name === 'string' &&
    typeof value.destinationCity === 'string' &&
    typeof value.destinationCountry === 'string' &&
    typeof value.startDate === 'string' &&
    typeof value.endDate === 'string'
  );
}

function asInvitation(value: unknown): InviteeInvitationDto {
  if (!isObject(value)) throw unreadable();
  if (
    !isUuid(value.id) ||
    typeof value.status !== 'string' ||
    !STATUSES.includes(value.status) ||
    typeof value.createdAt !== 'string' ||
    typeof value.expiresAt !== 'string'
  ) {
    throw unreadable();
  }
  // trip and invitedBy are optional (absent when REVOKED). A present but malformed one is not
  // quietly dropped: the answer is not what was expected.
  const { trip, invitedBy } = value;
  if (trip != null && !isTripDto(trip)) throw unreadable();
  if (invitedBy != null && !(isObject(invitedBy) && typeof invitedBy.displayName === 'string')) {
    throw unreadable();
  }
  return {
    id: value.id,
    status: value.status as InvitationStatus,
    createdAt: value.createdAt,
    expiresAt: value.expiresAt,
    ...(trip != null ? { trip: trip as InviteeTripDto } : {}),
    ...(invitedBy != null
      ? { invitedBy: { displayName: (invitedBy as { displayName: string }).displayName } }
      : {}),
  };
}

function asAccepted(value: unknown): AcceptedInvitationDto {
  if (!isObject(value) || !isUuid(value.tripId)) throw unreadable();
  if (typeof value.role !== 'string' || !ROLES.includes(value.role)) throw unreadable();
  return { tripId: value.tripId, role: value.role as InvitationRole };
}

const invitationPath = (id: string) => `/invitations/${encodeURIComponent(id)}`;

/** Same bound as the other writes: from the call until it settles (see `withDeadline`). */
export const INVITATION_RESPONSE_DEADLINE_MS = 20_000;

/** GET /invitations: the caller's PENDING, unexpired invitations, newest first, at most 100. */
export async function listMyInvitations(
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<InviteeInvitationDto[]> {
  const body = await apiFetch<unknown>('/invitations', { signal, expectUserId });
  const items = isObject(body) ? body.items : undefined;
  if (!Array.isArray(items)) throw unreadable();
  return items.map(asInvitation);
}

/** GET /invitations/{id}: any status. 404 is the same for an unknown id and another account's. */
export async function getInvitation(
  id: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<InviteeInvitationDto> {
  return asInvitation(await apiFetch<unknown>(invitationPath(id), { signal, expectUserId }));
}

/**
 * POST /invitations/{id}/accept (no body): 200 {tripId, role}. Never retried here or by the
 * caller: a lost answer is settled by reading the invitation (`getInvitation`), not by asking again.
 */
export async function acceptInvitation(
  id: string,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = INVITATION_RESPONSE_DEADLINE_MS,
): Promise<AcceptedInvitationDto> {
  return asAccepted(
    await withDeadline(
      (s) =>
        apiFetch<unknown>(`${invitationPath(id)}/accept`, {
          method: 'POST',
          signal: s,
          expectUserId,
        }),
      signal,
      deadlineMs,
    ),
  );
}

/** POST /invitations/{id}/decline (no body): 204, also when it was declined already. */
export async function declineInvitation(
  id: string,
  signal?: AbortSignal,
  expectUserId?: string,
  deadlineMs: number = INVITATION_RESPONSE_DEADLINE_MS,
): Promise<void> {
  await withDeadline(
    (s) =>
      apiFetch<unknown>(`${invitationPath(id)}/decline`, {
        method: 'POST',
        signal: s,
        expectUserId,
      }),
    signal,
    deadlineMs,
  );
}
