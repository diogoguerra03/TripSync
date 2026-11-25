import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useRef } from 'react';

import { ApiError } from '@/api/client';
import { describeError } from '@/api/describeError';
import { updateMe, type Me } from '@/api/me';
import { useAuth } from '@/features/auth/AuthProvider';

import { meKeys, useCurrentUser } from './useCurrentUser';

export type ProfileState =
  { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; me: Me };

export type SaveResult = { ok: true } | { ok: false; message: string };

/** Validation message for the displayName field from a 400 problem+json response, if any. */
function displayNameServerError(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 400) return null;
  const field = error.fieldErrors.find((e) => e.field === 'displayName');
  // Backend messages read as a continuation, e.g. "must not be blank".
  if (field) return `Display name ${field.message}.`;
  return error.detail ?? null;
}

type Variables = { displayName: string; userId: string };

/**
 * The profile screen's view of the current user (see `useCurrentUser`, the single source) plus the
 * display-name save. A successful save puts the server's answer into the current user's cache entry
 * (only if that entry still exists, so an answer arriving after sign-out or an account switch brings
 * nothing back); the user id travels with the request, not read when it ends.
 */
export function useProfile() {
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const query = useCurrentUser();
  const savingRef = useRef(false);

  const mutation = useMutation<Me, Error, Variables>({
    mutationFn: ({ displayName, userId: owner }) => updateMe(displayName, undefined, owner),
    onSuccess: async (me, { userId: owner }) => {
      // A read that started before the save must not overwrite its answer with the old name.
      await queryClient.cancelQueries({ queryKey: meKeys.current(owner) });
      // Only the field this save owns: another save of the same user (the username) may have been answered
      // first, and this older answer must not bring its old values back.
      queryClient.setQueryData<Me>(meKeys.current(owner), (old) =>
        old ? { ...old, displayName: me.displayName } : undefined,
      );
    },
  });

  const { data, isError, isFetching, error, refetch } = query;
  const state = useMemo<ProfileState>(() => {
    if (data) return { status: 'ready', me: data };
    if (isError && !isFetching) return { status: 'error', message: describeError(error) };
    return { status: 'loading' };
  }, [data, isError, isFetching, error]);

  const reload = useCallback(() => void refetch(), [refetch]);

  const save = useCallback(
    async (displayName: string): Promise<SaveResult> => {
      if (savingRef.current) return { ok: false, message: 'Already saving.' };
      if (userId === null) return { ok: false, message: 'You are not signed in.' };
      savingRef.current = true;
      try {
        await mutation.mutateAsync({ displayName, userId });
        return { ok: true };
      } catch (e) {
        return { ok: false, message: displayNameServerError(e) ?? describeError(e) };
      } finally {
        savingRef.current = false;
      }
    },
    [mutation, userId],
  );

  return { state, saving: mutation.isPending, reload, save };
}
