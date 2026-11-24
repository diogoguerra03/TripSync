import { useQuery, useQueryClient } from '@tanstack/react-query';

import { listInvitations, listMembers, type InvitationFilter } from '@/api/collaboration';
import { useAuth } from '@/features/auth/AuthProvider';

import { reactToAccessError } from './collaborationCache';
import { memberKeys } from './memberKeys';
import { isForbidden } from './messages';

type Options = {
  /** `false` stops every request (not focused, or not allowed to ask: see `useInvitations`). */
  enabled?: boolean;
};

type InvitationOptions = Options & {
  /** Called when the server answers 403 (only that: never for a network error, timeout or 5xx). */
  onDenied?: () => void;
};

/** The members of a trip (owner first). Readable by every member of the trip. */
export function useMembers(tripId: string, { enabled = true }: Options = {}) {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: memberKeys.list(userId, tripId),
    queryFn: async ({ signal }) => {
      try {
        return await listMembers(tripId, signal, userId ?? undefined);
      } catch (error) {
        reactToAccessError(queryClient, userId, tripId, error);
        throw error;
      }
    },
    enabled: enabled && userId !== null,
  });
}

/**
 * The owner's invitation list. `enabled` must be false for everyone who is not the owner: the
 * endpoint is owner-only and a member must never ask for it.
 */
export function useInvitations(
  tripId: string,
  filter: InvitationFilter,
  { enabled = true, onDenied }: InvitationOptions = {},
) {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: memberKeys.invitations(userId, tripId, filter),
    queryFn: async ({ signal }) => {
      try {
        return await listInvitations(tripId, filter, signal, userId ?? undefined);
      } catch (error) {
        reactToAccessError(queryClient, userId, tripId, error);
        if (isForbidden(error)) onDenied?.();
        throw error;
      }
    },
    enabled: enabled && userId !== null,
  });
}
