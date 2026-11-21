import { apiFetch } from './client';

export type Me = {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
};

/** The first call after sign-in also provisions the profile row on the backend. */
export function getMe(signal?: AbortSignal): Promise<Me> {
  return apiFetch<Me>('/me', { signal });
}

export function updateMe(displayName: string, signal?: AbortSignal): Promise<Me> {
  return apiFetch<Me>('/me', { method: 'PATCH', json: { displayName }, signal });
}
