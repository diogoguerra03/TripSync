import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef } from 'react';

import { ApiError } from '@/api/client';
import type { InvitationStatus } from '@/api/collaboration';
import { isUncertainOutcome } from '@/api/describeError';
import {
  acceptInvitation,
  declineInvitation,
  getInvitation,
  type AcceptedInvitationDto,
} from '@/api/invitations';
import { useAuth } from '@/features/auth/AuthProvider';

import {
  afterAccepted,
  afterDeclined,
  markStale,
  refreshLists,
  removeFromInbox,
} from './invitationCache';
import { invitationKeys } from './invitationKeys';
import { isGone, isNotFound, isVerificationUnavailable } from './messages';

/** Nobody is signed in to act for: refused before anything is sent (never an unbound request). */
const noUser = () => new ApiError('session_expired', 0, 'No signed-in user to act for.');

/**
 * What an accept came to:
 * - `accepted`: the server answered 200 with the trip and the caller's real role.
 * - `uncertain`: no usable answer (network, timeout, 5xx other than the verification outage,
 *   unreadable 2xx): the invitation may or may not have been accepted. Nothing is retried;
 *   `reconcile` reads the invitation once to find out.
 * - `failed`: the server refused (or nobody is signed in): see `describeInviteeError`.
 * - `ignored`: another response is already running.
 */
export type AcceptOutcome =
  | ({ kind: 'accepted' } & AcceptedInvitationDto)
  | { kind: 'uncertain'; error: unknown }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ignored' };

/** `declined` is a 204, which is also what the server answers when it was declined already. */
export type DeclineOutcome =
  | { kind: 'declined' }
  | { kind: 'uncertain'; error: unknown }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ignored' };

/** What reading the invitation again said (`unknown`: that read failed too). */
export type Reconciled =
  { kind: 'status'; status: InvitationStatus } | { kind: 'unknown'; error: unknown };

type Variables = { userId: string };

/**
 * The verification outage (the backend's own 502 / 503 problem body, see `isVerificationUnavailable`)
 * happens before anything is written: a definite refusal. Every other 5xx (a gateway's 502 / 503 /
 * 504 included) is uncertain, like a network error or a timeout.
 */
const isUncertain = (error: unknown) =>
  isUncertainOutcome(error) && !isVerificationUnavailable(error);

/**
 * Accept and decline of one invitation, exactly one request per call and never retried (mutations
 * are not retried; a second POST is only ever a deliberate new press after the first was settled).
 * One ref blocks a second call, of either kind, in the same tick. The user id travels in the
 * variables and is sent with the request (`expectUserId`); every cache edit is made for that user
 * with updaters that never create entries, so a late answer cannot revive what sign-out cleared.
 *
 * `reconcile` is the only thing to do after an uncertain result: one GET of the invitation (never a
 * POST). Whatever it learns is also written into the caches.
 */
export function useInvitationResponse(invitationId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const started = useRef(false);

  /** What a refusal or an unclear result means for the caches. */
  const react = useCallback(
    async (error: unknown, owner: string) => {
      const detail = invitationKeys.detail(owner, invitationId);
      if (isUncertain(error)) {
        try {
          // An answer that started before the POST could predate it: stop them; `reconcile` reads again.
          await queryClient.cancelQueries({ queryKey: invitationKeys.all(owner) });
        } finally {
          // Whatever the screen does next (or whether it is still there: the user may have left
          // while the request ran), the inbox, this invitation and the trip list can no longer be
          // trusted. Marked after the cancel (a reverted fetch would restore the old flag). Reads
          // nothing now and creates nothing; the next My Trips focus reads them from the server.
          markStale(queryClient, owner);
        }
        return;
      }
      if (!(error instanceof ApiError) || error.kind !== 'http') return;
      if (isGone(error) || isNotFound(error)) {
        removeFromInbox(queryClient, owner, invitationId);
        void queryClient.invalidateQueries({ queryKey: detail });
        void queryClient.invalidateQueries({ queryKey: invitationKeys.mine(owner) });
      } else if (error.status === 409 && error.code !== 'trip_full') {
        // trip_full leaves the invitation pending: nothing changed, nothing to read again.
        void queryClient.invalidateQueries({ queryKey: detail });
        void queryClient.invalidateQueries({ queryKey: invitationKeys.mine(owner) });
      }
    },
    [invitationId, queryClient],
  );

  const { mutateAsync: acceptAsync } = useMutation<AcceptedInvitationDto, Error, Variables>({
    mutationFn: ({ userId: owner }) => acceptInvitation(invitationId, undefined, owner),
    onSuccess: ({ tripId }, { userId: owner }) =>
      afterAccepted(queryClient, owner, invitationId, tripId),
    onError: (error, { userId: owner }) => react(error, owner),
  });

  const { mutateAsync: declineAsync } = useMutation<void, Error, Variables>({
    mutationFn: ({ userId: owner }) => declineInvitation(invitationId, undefined, owner),
    onSuccess: (_, { userId: owner }) => afterDeclined(queryClient, owner, invitationId),
    onError: (error, { userId: owner }) => react(error, owner),
  });

  const accept = useCallback(async (): Promise<AcceptOutcome> => {
    if (userId === null) return { kind: 'failed', error: noUser() };
    if (started.current) return { kind: 'ignored' };
    started.current = true;
    try {
      const result = await acceptAsync({ userId });
      return { kind: 'accepted', ...result };
    } catch (error) {
      return isUncertain(error) ? { kind: 'uncertain', error } : { kind: 'failed', error };
    } finally {
      started.current = false;
    }
  }, [acceptAsync, userId]);

  const decline = useCallback(async (): Promise<DeclineOutcome> => {
    if (userId === null) return { kind: 'failed', error: noUser() };
    if (started.current) return { kind: 'ignored' };
    started.current = true;
    try {
      await declineAsync({ userId });
      return { kind: 'declined' };
    } catch (error) {
      return isUncertain(error) ? { kind: 'uncertain', error } : { kind: 'failed', error };
    } finally {
      started.current = false;
    }
  }, [declineAsync, userId]);

  /** Marks the inbox and trip list stale without reading them now. Never sends a POST. */
  const stale = useCallback(() => {
    if (userId !== null) markStale(queryClient, userId);
  }, [queryClient, userId]);

  /**
   * One GET of the invitation, whatever happened to the POST. The answer lands in the invitation's
   * cache entry (the screen shows it); a status other than PENDING takes it out of the inbox, and
   * the inbox and the trip list are read again. A failed read marks them stale instead.
   */
  const reconcile = useCallback(async (): Promise<Reconciled> => {
    if (userId === null) return { kind: 'unknown', error: noUser() };
    try {
      const invitation = await queryClient.fetchQuery({
        queryKey: invitationKeys.detail(userId, invitationId),
        queryFn: ({ signal }) => getInvitation(invitationId, signal, userId),
        staleTime: 0,
        retry: false,
      });
      if (invitation.status !== 'PENDING') removeFromInbox(queryClient, userId, invitationId);
      refreshLists(queryClient, userId);
      return { kind: 'status', status: invitation.status };
    } catch (error) {
      if (isNotFound(error)) removeFromInbox(queryClient, userId, invitationId);
      markStale(queryClient, userId);
      return { kind: 'unknown', error };
    }
  }, [invitationId, queryClient, userId]);

  return { accept, decline, reconcile, markStale: stale };
}
