import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useMemo } from 'react';

import { listMyInvitations, type InviteeInvitationDto } from '@/api/invitations';
import { useAuth } from '@/features/auth/AuthProvider';

import { invitationKeys } from './invitationKeys';

export type InboxResult = {
  /** Only from a successful, user-scoped read; empty while loading or after any failure. */
  items: InviteeInvitationDto[];
  isLoading: boolean;
  /** A read is running (also a retry after a failure). */
  isFetching: boolean;
  /** The last read failed. Whatever was loaded before is not shown or counted (it may be stale or no longer allowed). */
  error: Error | null;
  refetch: () => void;
};

/**
 * The signed-in user's pending invitations (GET /invitations). Asks the server only while the
 * screen is focused and someone is signed in; the key starts with the user's id.
 */
export function useMyInvitations(): InboxResult {
  const userId = useAuth().user?.id ?? null;
  const focused = useIsFocused();
  const { data, error, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: invitationKeys.mine(userId),
    queryFn: ({ signal }) => listMyInvitations(signal, userId ?? undefined),
    enabled: userId !== null && focused,
    // Every read of the inbox makes the server verify the email: switching back to the app must not
    // repeat a refused (403) or throttled (429) read behind the Retry-After hint. Retry, My Trips
    // focus and invalidation still read it.
    refetchOnWindowFocus: false,
  });

  return useMemo<InboxResult>(
    () => ({
      items: isError ? [] : (data ?? []),
      isLoading: isPending && !isError,
      isFetching,
      error: isError ? error : null,
      refetch: () => void refetch(),
    }),
    [data, error, isPending, isError, isFetching, refetch],
  );
}
