import { apiFetch } from './client';

export type Me = {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  /** The public handle; null until claimed. Not an identity. */
  username: string | null;
  /** Derived by the server: true while there is no username. */
  usernameRequired: boolean;
  /** When the username may be renamed again (ISO); null until the first rename. May be in the past. */
  usernameChangeableAt: string | null;
};

/**
 * The first call after sign-in also provisions the profile row on the backend. `expectUserId` is the
 * owner of the query key: the request is not sent if the stored session belongs to someone else.
 */
export function getMe(signal?: AbortSignal, expectUserId?: string): Promise<Me> {
  return apiFetch<Me>('/me', { signal, expectUserId });
}

export function updateMe(
  displayName: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<Me> {
  return apiFetch<Me>('/me', { method: 'PATCH', json: { displayName }, signal, expectUserId });
}

/**
 * PUT /me/username: claims the username (first use: the mandatory setup). The answer is the complete current user, exactly
 * as GET /me. The server trims and lowercases; it does not strip a leading "@".
 */
export function setUsername(
  username: string,
  signal?: AbortSignal,
  expectUserId?: string,
): Promise<Me> {
  return apiFetch<Me>('/me/username', { method: 'PUT', json: { username }, signal, expectUserId });
}
