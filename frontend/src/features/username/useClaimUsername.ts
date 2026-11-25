import { useMutation, useQueryClient } from '@tanstack/react-query';

import { ApiError } from '@/api/client';
import { setUsername, type Me } from '@/api/me';
import { useAuth } from '@/features/auth/AuthProvider';
import { meKeys } from '@/features/profile/useCurrentUser';

type Variables = { username: string; userId: string };

/**
 * Claims the signed-in user's username (PUT /me/username). The answer is the complete current user:
 * it goes straight into that user's `['me', id]` entry (no extra GET; a read still running from before is cancelled first), which is what opens the gate.
 * Only an entry that still exists is replaced, and the user id travels with the request, so an answer
 * arriving after sign-out or an account switch changes nothing for anyone. Never retried.
 */
export function useClaimUsername() {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;

  const mutation = useMutation<Me, Error, Variables>({
    mutationFn: ({ username, userId: owner }) => setUsername(username, undefined, owner),
    onSuccess: async (me, { userId: owner }) => {
      // A read that started before the claim (window focus) would answer with the old "required" state
      // and overwrite this: cancel it first. Awaited, so the cache is correct before the claim resolves.
      await queryClient.cancelQueries({ queryKey: meKeys.current(owner) });
      queryClient.setQueryData<Me>(meKeys.current(owner), (old) => (old ? me : undefined));
    },
  });

  return {
    isPending: mutation.isPending,
    claim: (username: string): Promise<Me> => {
      // Nobody signed in to act for: refused before anything is sent.
      if (userId === null) {
        return Promise.reject(new ApiError('session_expired', 0, 'No signed-in user to act for.'));
      }
      return mutation.mutateAsync({ username, userId });
    },
  };
}
