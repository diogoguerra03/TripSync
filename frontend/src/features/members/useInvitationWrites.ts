import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';

import { ApiError } from '@/api/client';
import {
  createInvitation,
  listInvitations,
  resendInvitation,
  revokeInvitation,
  type InvitationDto,
  type InviteeInput,
} from '@/api/collaboration';
import { isUncertainOutcome } from '@/api/describeError';
import { useAuth } from '@/features/auth/AuthProvider';
import { holdUpdates } from '@/features/realtime/localWrites';
import { memberWriteKey } from '@/features/realtime/writeKeys';

import {
  addInvitation,
  markRevoked,
  reactToAccessError,
  refreshInvitations,
  replaceInvitation,
} from './collaborationCache';
import { memberKeys } from './memberKeys';

/** Nobody is signed in to act for: refused before anything is sent (never an unbound request). */
const noUser = () => new ApiError('session_expired', 0, 'No signed-in user to act for.');

/**
 * What a create came to:
 * - `created`: the server answered 201 with the invitation.
 * - `uncertain`: no usable answer (network, timeout, 5xx, unreadable 2xx): the invitation may or may
 *   not exist. Nothing is retried; `reconcile` reads the list once to find out.
 * - `failed`: the server refused (or nobody is signed in): nothing was created.
 * - `ignored`: a second call while one runs.
 */
export type CreateOutcome =
  | { kind: 'created'; invitation: InvitationDto }
  | { kind: 'uncertain'; error: unknown }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ignored' };

/** What the list says about an invitation whose creation was unclear. */
export type Reconciliation = 'found' | 'absent' | 'unknown';

type CreateVariables = { invitee: InviteeInput; userId: string };

/**
 * Whether a listed invitation is for what was just submitted. Only used to settle an unclear create.
 * The username comparison mirrors the little the server does to it (trim, one leading @, case); the
 * server alone decides what is a valid username.
 */
function isFor(item: InvitationDto, invitee: InviteeInput): boolean {
  if (invitee.username !== undefined) {
    const wanted = invitee.username.trim().replace(/^@/, '').toLowerCase();
    return item.inviteeType === 'USER' && item.inviteeUsername?.toLowerCase() === wanted;
  }
  const wanted = invitee.email.trim().toLowerCase();
  return item.inviteeType === 'EMAIL' && item.inviteeEmail.toLowerCase() === wanted;
}

/**
 * Creates an invitation, exactly once per call and never retried (a second POST could answer 409
 * already_pending for what the first one did). A ref blocks a second call in the same tick. The
 * user id travels in the variables and is sent with the request (`expectUserId`).
 *
 * After an unclear result the open lists are cancelled (an answer that started before could
 * predate the invitation) and `reconcile(invitee)` reads the open list once, so the caller can say
 * whether the invitation exists instead of guessing.
 */
export function useCreateInvitation(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const started = useRef(false);

  const { mutateAsync } = useMutation<InvitationDto, Error, CreateVariables>({
    mutationKey: memberWriteKey(userId, tripId),
    mutationFn: ({ invitee, userId: owner }) => createInvitation(tripId, invitee, undefined, owner),
    onSuccess: (invitation, { userId: owner }) => {
      addInvitation(queryClient, owner, tripId, invitation);
      void refreshInvitations(queryClient, owner, tripId);
    },
    onError: async (error, { userId: owner }) => {
      reactToAccessError(queryClient, owner, tripId, error, 'create');
      if (isUncertainOutcome(error)) {
        await queryClient.cancelQueries({ queryKey: memberKeys.allInvitations(owner, tripId) });
      }
    },
  });

  const create = useCallback(
    async (invitee: InviteeInput): Promise<CreateOutcome> => {
      if (userId === null) return { kind: 'failed', error: noUser() };
      if (started.current) return { kind: 'ignored' };
      started.current = true;
      const release = holdUpdates(queryClient, userId, tripId, ['members']);
      try {
        const invitation = await mutateAsync({ invitee, userId });
        return { kind: 'created', invitation };
      } catch (error) {
        return isUncertainOutcome(error) ? { kind: 'uncertain', error } : { kind: 'failed', error };
      } finally {
        release();
        started.current = false;
      }
    },
    [mutateAsync, queryClient, tripId, userId],
  );

  /**
   * Marks every invitation list of the trip stale without reading it now (`refetchType: 'none'`):
   * whoever shows them next (the details screen when focused again) reads them from the server.
   * Never sends a POST.
   */
  const markStale = useCallback(() => {
    if (userId === null) return;
    void queryClient.invalidateQueries({
      queryKey: memberKeys.allInvitations(userId, tripId),
      refetchType: 'none',
    });
  }, [queryClient, tripId, userId]);

  /** One GET of the open list; says whether an invitation for `invitee` is in it. */
  const reconcile = useCallback(
    async (invitee: InviteeInput): Promise<Reconciliation> => {
      if (userId === null) return 'unknown';
      // A remote change must not cancel this read.
      const release = holdUpdates(queryClient, userId, tripId, ['members']);
      try {
        const items = await queryClient.fetchQuery({
          queryKey: memberKeys.invitations(userId, tripId, 'PENDING'),
          queryFn: ({ signal }) => listInvitations(tripId, 'PENDING', signal, userId),
          staleTime: 0,
        });
        void refreshInvitations(queryClient, userId, tripId);
        return items.some((i) => isFor(i, invitee)) ? 'found' : 'absent';
      } catch (error) {
        reactToAccessError(queryClient, userId, tripId, error);
        // The cancelled lists were left as they were before the create: they must not be trusted.
        markStale();
        return 'unknown';
      } finally {
        release();
      }
    },
    [queryClient, tripId, userId, markStale],
  );

  return { create, reconcile, markStale };
}

export type ActionKind = 'revoke' | 'resend';

/**
 * - `done`: the server accepted it (`invitation` is the updated row of a resend).
 * - `uncertain`: no usable answer; the lists were cancelled and are read again.
 * - `failed`: the server refused (or nobody is signed in).
 * - `ignored`: another action is running.
 */
export type ActionOutcome =
  | { kind: 'done'; invitation?: InvitationDto }
  | { kind: 'uncertain'; error: unknown }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ignored' };

type ActionVariables = { kind: ActionKind; invitationId: string; userId: string };

/**
 * Revoke and resend of the invitations in the list: one at a time (`busy` says which invitation),
 * each press sends at most one request, nothing is retried. A refusal or an unclear result also
 * refreshes the list, so the row on screen shows what the server holds.
 */
export function useInvitationActions(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const started = useRef(false);
  const [busy, setBusy] = useState<{ kind: ActionKind; invitationId: string } | null>(null);

  const { mutateAsync } = useMutation<InvitationDto | undefined, Error, ActionVariables>({
    mutationKey: memberWriteKey(userId, tripId),
    mutationFn: async ({ kind, invitationId, userId: owner }) => {
      if (kind === 'resend') return resendInvitation(tripId, invitationId, undefined, owner);
      await revokeInvitation(tripId, invitationId, undefined, owner);
      return undefined;
    },
    onSuccess: (invitation, { kind, invitationId, userId: owner }) => {
      if (kind === 'revoke') markRevoked(queryClient, owner, tripId, invitationId);
      else if (invitation) replaceInvitation(queryClient, owner, tripId, invitation);
      void refreshInvitations(queryClient, owner, tripId);
    },
    onError: async (error, { userId: owner }) => {
      reactToAccessError(queryClient, owner, tripId, error, 'invitation');
      if (isUncertainOutcome(error)) {
        await queryClient.cancelQueries({ queryKey: memberKeys.allInvitations(owner, tripId) });
        void refreshInvitations(queryClient, owner, tripId);
      } else if (error instanceof ApiError && error.status === 409) {
        void refreshInvitations(queryClient, owner, tripId);
      }
    },
  });

  const run = useCallback(
    async (kind: ActionKind, invitationId: string): Promise<ActionOutcome> => {
      if (userId === null) return { kind: 'failed', error: noUser() };
      if (started.current) return { kind: 'ignored' };
      started.current = true;
      setBusy({ kind, invitationId });
      const release = holdUpdates(queryClient, userId, tripId, ['members']);
      try {
        const invitation = await mutateAsync({ kind, invitationId, userId });
        return { kind: 'done', invitation };
      } catch (error) {
        return isUncertainOutcome(error) ? { kind: 'uncertain', error } : { kind: 'failed', error };
      } finally {
        release();
        started.current = false;
        setBusy(null);
      }
    },
    [mutateAsync, queryClient, tripId, userId],
  );

  const revoke = useCallback((id: string) => run('revoke', id), [run]);
  const resend = useCallback((id: string) => run('resend', id), [run]);
  return { revoke, resend, busy };
}
