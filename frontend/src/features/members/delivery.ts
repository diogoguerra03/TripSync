/**
 * Whether the app offers "Resend" for an invitation. It does: the backend can queue a notification
 * email (Brevo) for a create or a resend, for both email and username invitations. Queued is not
 * delivered: it may be switched off on the server, skipped (the invitation is no longer open, a daily
 * limit applies) or fail at the provider, and the invitation itself never depends on it, so every
 * sentence in `messages.ts` says "we try to email", never that something arrived.
 *
 * Setting this to false hides Resend again (the resend code and its server route stay).
 */
export const EMAIL_DELIVERY_AVAILABLE = true;
