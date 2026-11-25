import { useMutation, useQueryClient } from '@tanstack/react-query';

import { ApiError } from '@/api/client';
import { setUsername, type Me } from '@/api/me';
import { useAuth } from '@/features/auth/AuthProvider';
import { meKeys } from '@/features/profile/useCurrentUser';

type Variables = { username: string; userId: string };

/**
 * Sets the signed-in user's username (PUT /me/username): the first claim (setup) and later renames use
 * the same endpoint and this same hook. The answer is the complete current user: it goes straight into
 * that user's `['me', id]` entry (no extra GET; a read still running from before is cancelled first, so
 * it cannot overwrite the answer with older data). Only an entry that still exists is replaced, and the
 * user id travels with the request, so an answer arriving after sign-out or an account switch changes
 * nothing for anyone. Never retried, never optimistic.
 *
 * Two failures carry server information about the account, and only they touch the cache (still for
 * the user the request was made for): a cooldown answer brings the authoritative `nextChangeAt`, which
 * replaces `usernameChangeableAt`, and "state changed" marks the entry stale so it is read once more.
 */
export function useSetUsername() {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;

  const mutation = useMutation<Me, Error, Variables>({
    mutationFn: ({ username, userId: owner }) => setUsername(username, undefined, owner),
    onSuccess: async (me, { userId: owner }) => {
      await queryClient.cancelQueries({ queryKey: meKeys.current(owner) });
      // Only the fields this operation owns (the answer is the whole user, but a display-name save of the
      // same user may have been answered meanwhile and must not be undone by this older copy).
      queryClient.setQueryData<Me>(meKeys.current(owner), (old) =>
        old
          ? {
              ...old,
              username: me.username,
              usernameRequired: me.usernameRequired,
              usernameChangeableAt: me.usernameChangeableAt,
            }
          : undefined,
      );
    },
    onError: async (error, { userId: owner }) => {
      if (!(error instanceof ApiError) || error.status !== 409) return;
      if (error.code === 'username_change_cooldown' && error.nextChangeAt) {
        const next = error.nextChangeAt;
        await queryClient.cancelQueries({ queryKey: meKeys.current(owner) });
        queryClient.setQueryData<Me>(meKeys.current(owner), (old) =>
          old ? { ...old, usernameChangeableAt: next } : undefined,
        );
      } else if (error.code === 'username_state_changed') {
        void queryClient.invalidateQueries({ queryKey: meKeys.current(owner) });
      }
    },
  });

  return {
    isPending: mutation.isPending,
    save: (username: string): Promise<Me> => {
      // Nobody signed in to act for: refused before anything is sent.
      if (userId === null) {
        return Promise.reject(new ApiError('session_expired', 0, 'No signed-in user to act for.'));
      }
      return mutation.mutateAsync({ username, userId });
    },
  };
}
