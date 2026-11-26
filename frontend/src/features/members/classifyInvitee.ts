import type { InviteeInput } from '@/api/collaboration';
import { normalizeEmail, validateEmail } from '@/features/auth/validation';

/**
 * An optional single leading `@`, then only the characters a username can have (either case). This is
 * deliberately not the username grammar (length, separators, a letter): the server decides that. It
 * keeps out text that cannot be a username, such as one with `@` anywhere but the front. A mistyped
 * email that still has this shape (`@gmail.com`, `bo.example.com`) is looked up as a username.
 */
const USERNAME_SHAPE = /^@?[A-Za-z0-9._]+$/;

/**
 * What the single "Email or username" field holds, decided once at submit: a valid email, else
 * something shaped like a username (sent trimmed and otherwise as typed), else null.
 */
export function classifyInvitee(raw: string): InviteeInput | null {
  if (validateEmail(raw) === null) return { email: normalizeEmail(raw) };
  const text = raw.trim();
  return USERNAME_SHAPE.test(text) ? { username: text } : null;
}
