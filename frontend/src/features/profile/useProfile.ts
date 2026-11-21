import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from '@/api/client';
import { getMe, updateMe, type Me } from '@/api/me';

export type ProfileState =
  { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; me: Me };

export type SaveResult = { ok: true } | { ok: false; message: string };

/** A short, user-facing explanation. Never includes tokens or raw server internals. */
export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.kind === 'network') return 'Could not reach the server. Check your connection.';
    if (error.kind === 'timeout') return 'The server took too long to respond. Try again.';
    if (error.kind === 'session_expired') return 'Your session has expired. Please sign in again.';
    if (error.status >= 500) return 'Something went wrong on our side. Try again later.';
  }
  return 'Something went wrong. Try again.';
}

/** Validation message for the displayName field from a 400 problem+json response, if any. */
function displayNameServerError(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 400) return null;
  const field = error.fieldErrors.find((e) => e.field === 'displayName');
  // Backend messages read as a continuation, e.g. "must not be blank".
  if (field) return `Display name ${field.message}.`;
  return error.detail ?? null;
}

/** Loads the signed-in user's profile from the backend and saves display-name changes. */
export function useProfile() {
  const [state, setState] = useState<ProfileState>({ status: 'loading' });
  const [saving, setSaving] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const savingRef = useRef(false);

  const fetchProfile = useCallback(() => {
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    getMe(ac.signal).then(
      (me) => {
        if (!ac.signal.aborted) setState({ status: 'ready', me });
      },
      (error: unknown) => {
        if (!ac.signal.aborted) setState({ status: 'error', message: describeError(error) });
      },
    );
  }, []);

  // The initial state is already "loading", so the first fetch does not need to set it again.
  useEffect(() => {
    fetchProfile();
    return () => controller.current?.abort();
  }, [fetchProfile]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    fetchProfile();
  }, [fetchProfile]);

  const save = useCallback(async (displayName: string): Promise<SaveResult> => {
    if (savingRef.current) return { ok: false, message: 'Already saving.' };
    savingRef.current = true;
    setSaving(true);
    try {
      const me = await updateMe(displayName);
      setState({ status: 'ready', me });
      return { ok: true };
    } catch (error) {
      return { ok: false, message: displayNameServerError(error) ?? describeError(error) };
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, []);

  return { state, saving, reload, save };
}
