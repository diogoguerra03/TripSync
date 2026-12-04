import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '@/api/client';
import { removeMember, type MemberDto } from '@/api/collaboration';
import { isUncertainOutcome } from '@/api/describeError';
import { refreshBookings } from '@/features/bookings/bookingCache';
import { refreshChecklists } from '@/features/checklists/checklistCache';
import { refreshFinance } from '@/features/expenses/financeCache';
import { useAuth } from '@/features/auth/AuthProvider';
import { holdUpdates } from '@/features/realtime/localWrites';
import { tripKeys } from '@/features/trips/useTrips';

import { reactToAccessError } from './collaborationCache';
import { memberKeys } from './memberKeys';

/**
 * - `removed`: the server answered 204.
 * - `uncertain`: no usable answer; the member list is read again, nothing is retried.
 * - `failed`: the server refused (or nobody is signed in).
 * - `ignored`: another removal is running, or the account changed: nothing to report.
 */
export type RemoveOutcome =
  | { kind: 'removed' }
  | { kind: 'uncertain'; error: unknown }
  | { kind: 'failed'; error: unknown }
  | { kind: 'ignored' };

/**
 * The owner removes a member: one DELETE per press, never retried, one at a time (`removing` says
 * whom). The row leaves the list only when the server says so. Every cache write is under the id of
 * the user who started it, and an answer that arrives for another account reports nothing.
 */
export function useRemoveMember(tripId: string) {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);
  // Both scoped by user: another account's request neither blocks nor shows on this one.
  const started = useRef<string | null>(null);
  const [running, setRunning] = useState<{ owner: string; memberId: string } | null>(null);
  const removing = running !== null && running.owner === userId ? running.memberId : null;

  const remove = useCallback(
    async (memberId: string): Promise<RemoveOutcome> => {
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
      /** The member list (and with it the invitations), the trip and its member count. */
      const readAgain = () => {
        void queryClient.invalidateQueries({ queryKey: memberKeys.list(owner, tripId) });
        void queryClient.invalidateQueries({ queryKey: tripKeys.detail(owner, tripId) });
        void queryClient.invalidateQueries({ queryKey: tripKeys.list(owner) });
        // Who is a former member changed.
        void refreshFinance(queryClient, owner, tripId);
        // Their items are unassigned now.
        void refreshChecklists(queryClient, owner, tripId);
        // A removed member can no longer delete what they added.
        void refreshBookings(queryClient, owner, tripId);
      };
      let outcome: RemoveOutcome;
      try {
        await removeMember(tripId, memberId, undefined, owner);
        // A read that started before the removal could put the row back: cancel it first.
        await queryClient.cancelQueries({ queryKey: memberKeys.list(owner, tripId), exact: true });
        queryClient.setQueryData<MemberDto[]>(memberKeys.list(owner, tripId), (old) =>
          old?.filter((m) => m.userId !== memberId),
        );
        readAgain();
        outcome = { kind: 'removed' };
      } catch (error) {
        if (isUncertainOutcome(error)) {
          await queryClient.cancelQueries({ queryKey: memberKeys.list(owner, tripId) });
          outcome = { kind: 'uncertain', error };
        } else {
          reactToAccessError(queryClient, owner, tripId, error, 'invitation');
          outcome = { kind: 'failed', error };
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

  return { remove, removing };
}
