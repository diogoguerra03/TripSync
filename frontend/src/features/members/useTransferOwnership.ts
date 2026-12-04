import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '@/api/client';
import { transferOwnership, type MemberDto } from '@/api/collaboration';
import { isUncertainOutcome } from '@/api/describeError';
import { getTrip, type TripDto } from '@/api/trips';
import { refreshBookings } from '@/features/bookings/bookingCache';
import { refreshChecklists } from '@/features/checklists/checklistCache';
import { refreshFinance } from '@/features/expenses/financeCache';
import { useAuth } from '@/features/auth/AuthProvider';
import { holdUpdates } from '@/features/realtime/localWrites';
import { isTripOwner } from '@/features/trips/mapTrip';
import { putTrip } from '@/features/trips/tripCache';
import { tripKeys } from '@/features/trips/useTrips';

import { reactToAccessError } from './collaborationCache';
import { memberKeys } from './memberKeys';

/**
 * - `transferred`: confirmed: the server answered 204, or the answer was lost and a read of the trip
 *   shows the target as its owner.
 * - `uncertain`: no usable answer and no proof either way; nothing is retried. `stillOwner` is true
 *   only when that read worked and still shows this account as the owner.
 * - `failed`: confirmed: the server refused (or nobody is signed in).
 * - `ignored`: another transfer is running, or the account changed: nothing to report.
 */
export type TransferOutcome =
  | { kind: 'transferred' }
  | { kind: 'uncertain'; stillOwner: boolean }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ignored' };

/** Everything that carries who owns this trip, for one user. Nothing of any other trip. */
function ownershipKeys(owner: string, tripId: string) {
  return [
    tripKeys.detail(owner, tripId),
    tripKeys.list(owner),
    memberKeys.list(owner, tripId),
  ] as const;
}

/**
 * What a 204 says: `heir` owns the trip and `owner` is a member of it. Applied at once so no owner
 * control survives the answer (the reads that follow are the authority). Only existing entries
 * change (see `tripCache`). The owner-only invitation lists are not removed here: the screen still
 * believes it is the owner's until it renders again, and would ask for them again. The section
 * drops them once it has seen the new role.
 */
function applyTransfer(client: QueryClient, owner: string, tripId: string, heir: string) {
  const demote = (trip: TripDto): TripDto => ({ ...trip, role: 'MEMBER', ownerId: heir });
  client.setQueryData<TripDto>(tripKeys.detail(owner, tripId), (old) =>
    old ? demote(old) : undefined,
  );
  client.setQueryData<TripDto[]>(tripKeys.list(owner), (old) =>
    old ? old.map((t) => (t.id === tripId ? demote(t) : t)) : undefined,
  );
  client.setQueryData<MemberDto[]>(memberKeys.list(owner, tripId), (old) =>
    old
      ?.map((m): MemberDto => {
        if (m.userId === heir) return { ...m, role: 'OWNER' };
        return m.userId === owner ? { ...m, role: 'MEMBER' } : m;
      })
      // The server lists the owner first; the sort is stable for everybody else.
      .sort((a, b) => Number(b.role === 'OWNER') - Number(a.role === 'OWNER')),
  );
}

/**
 * The owner hands the trip to a member: one POST per press, never retried, one at a time
 * (`transferring` says to whom). Same account rules as `useRemoveMember`: every cache write is
 * under the id of the user who started it, and an answer that arrives for another account reports
 * nothing.
 */
export function useTransferOwnership(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);
  // Both scoped by user: another account's request neither blocks nor shows on this one.
  const started = useRef<string | null>(null);
  const [running, setRunning] = useState<{ owner: string; memberId: string } | null>(null);
  const transferring = running !== null && running.owner === userId ? running.memberId : null;
  /** Whether this account has a transfer under way right now (readable between renders). */
  const isRunning = useCallback(
    () => started.current !== null && started.current === currentUser.current,
    [],
  );

  const transfer = useCallback(
    async (memberId: string): Promise<TransferOutcome> => {
      const owner = userId;
      if (owner === null) {
        return {
          kind: 'failed',
          error: new ApiError('session_expired', 0, 'No signed-in user to act for.'),
        };
      }
      // The press may come from a dialog opened before the account changed.
      if (started.current === owner || currentUser.current !== owner) return { kind: 'ignored' };
      started.current = owner;
      setRunning({ owner, memberId });
      // Remote changes wait until this write is settled.
      const release = holdUpdates(queryClient, owner, tripId, ['trip', 'members']);
      // `exact`: the member list's key is also the prefix of the owner-only invitation lists,
      // which a former owner must not ask for.
      const cancelReads = () =>
        Promise.all(
          ownershipKeys(owner, tripId).map((queryKey) =>
            queryClient.cancelQueries({ queryKey, exact: true }),
          ),
        );
      const readAgain = () => {
        ownershipKeys(owner, tripId).forEach(
          (queryKey) => void queryClient.invalidateQueries({ queryKey, exact: true }),
        );
      };
      /** Reads in flight could bring old roles back, or be refused to a former owner. */
      const stopReads = async () => {
        await cancelReads();
        await queryClient.cancelQueries({ queryKey: memberKeys.allInvitations(owner, tripId) });
      };
      const confirmed = async (): Promise<TransferOutcome> => {
        await stopReads();
        // Who may change expenses and settings changed with the roles.
        void refreshFinance(queryClient, owner, tripId);
        // And who may delete a checklist.
        void refreshChecklists(queryClient, owner, tripId);
        // And who may delete a booking.
        void refreshBookings(queryClient, owner, tripId);
        applyTransfer(queryClient, owner, tripId, memberId);
        return { kind: 'transferred' };
      };
      /**
       * A list's first read that `stopReads` cancelled has nothing to show and nobody to ask for it
       * again: while this account may still be the owner, ask. (A list that has data keeps it.)
       */
      const resumeInvitations = () =>
        void queryClient.refetchQueries({
          queryKey: memberKeys.allInvitations(owner, tripId),
          type: 'active',
          predicate: (query) => query.state.data === undefined,
        });
      /** One GET, never another POST: what does the server say about the owner now? */
      const check = async (): Promise<TransferOutcome> => {
        await stopReads();
        try {
          const trip = await getTrip(tripId, undefined, owner);
          if (trip.role === 'MEMBER' && trip.ownerId === memberId) return await confirmed();
          putTrip(queryClient, owner, trip);
          const stillOwner = isTripOwner(trip, owner);
          if (stillOwner) resumeInvitations();
          return { kind: 'uncertain', stillOwner };
        } catch {
          // Whatever it was (offline, gone, signed out): nothing is known. `readAgain` follows.
          resumeInvitations();
          return { kind: 'uncertain', stillOwner: false };
        }
      };
      let outcome: TransferOutcome;
      try {
        try {
          await transferOwnership(tripId, memberId, undefined, owner);
          outcome = await confirmed();
        } catch (error) {
          if (isUncertainOutcome(error) || !(error instanceof ApiError)) {
            outcome = await check();
          } else {
            reactToAccessError(queryClient, owner, tripId, error, 'invitation');
            outcome = { kind: 'failed', error };
          }
        }
        readAgain();
      } finally {
        release();
        if (started.current === owner) started.current = null;
        setRunning((now) => (now?.owner === owner ? null : now));
      }
      return currentUser.current === owner ? outcome : { kind: 'ignored' };
    },
    [queryClient, tripId, userId],
  );

  return { transfer, transferring, isRunning };
}
