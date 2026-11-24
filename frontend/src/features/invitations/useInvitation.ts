import { useQuery, useQueryClient } from '@tanstack/react-query';

import { getInvitation, isUuid } from '@/api/invitations';
import { useAuth } from '@/features/auth/AuthProvider';

import { removeFromInbox } from './invitationCache';
import { invitationKeys } from './invitationKeys';
import { isNotFound } from './messages';

type Options = {
  /** `false` stops every request (e.g. while the screen is not the one being looked at). */
  enabled?: boolean;
};

/**
 * One invitation of the signed-in user (GET /invitations/{id}). Nothing is requested for an id that
 * is not a UUID (it can only be a malformed link). Always read again when the screen opens: the
 * status decides what may be offered, so a cached one is never trusted. A 404 also takes the
 * invitation out of the inbox.
 */
export function useInvitation(id: string, { enabled = true }: Options = {}) {
  const userId = useAuth().user?.id ?? null;
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: invitationKeys.detail(userId, id),
    queryFn: async ({ signal }) => {
      try {
        return await getInvitation(id, signal, userId ?? undefined);
      } catch (error) {
        if (isNotFound(error)) {
          removeFromInbox(queryClient, userId, id);
          void queryClient.invalidateQueries({ queryKey: invitationKeys.mine(userId) });
        }
        throw error;
      }
    },
    enabled: enabled && isUuid(id) && userId !== null,
    staleTime: 0,
    // Same reason as the inbox: no verification call just because the app came back to the front.
    // The server still decides every response (a changed status is a 409 / 410 that refreshes it).
    refetchOnWindowFocus: false,
  });
}
