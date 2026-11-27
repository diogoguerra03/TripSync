import { ApiError } from '@/api/client';
import { describeError } from '@/api/describeError';
import type { InvitationRole } from '@/api/invitations';
import { formatWait } from '@/features/members/messages';

/**
 * Every sentence of the invitee screens (inbox, preview, accept, decline) lives here, so a test can
 * check that none of them claims an email went out or promises what the app does not do. Only the
 * server's status and machine `code` choose a sentence: never the server's own text.
 */

/** The inbox card on My Trips. */
export const inboxHeading = (count: number) => `Pending invitations (${count})`;
export const INBOX_LOADING_MESSAGE = 'Checking for pending invitations...';
export const INBOX_RETRY_LABEL = 'Try again';
export const INBOX_RETRY_ACCESSIBILITY_LABEL = 'Try again loading invitations';
export const inboxShowAllLabel = (count: number) => `Show all (${count})`;
export const INBOX_SHOW_FEWER_LABEL = 'Show fewer';
export const INBOX_SHOW_ALL_HINT = 'Lists every pending invitation';
export const INBOX_SHOW_FEWER_HINT = 'Lists only the newest pending invitations';
export const INBOX_ROW_HINT = 'Opens the invitation';
export const FALLBACK_TRIP_NAME = 'Trip invitation';
export const INBOX_NOT_VERIFIED_MESSAGE = 'Verify your email address to manage trip invitations.';
export const INBOX_UNAVAILABLE_MESSAGE = 'Invitations are unavailable for your account right now.';
export const INBOX_CANT_CHECK_MESSAGE = "We can't check invitations right now.";
export const inboxLoadError = (error: unknown) =>
  `We couldn't load your invitations. ${describeInviteeError(error, 'load')}`;
export const inboxRowLabel = (name: string) => `Open invitation to ${name}`;
export const invitedByText = (name: string) => `Invited by ${name}`;
export const expiresText = (when: string) => `Expires ${when}`;
export const expiredText = (when: string) => `Expired ${when}`;

/** The preview dialog. */
export const PREVIEW_TITLE = 'Invitation';
export const PREVIEW_LOADING_TITLE = 'Loading invitation';
export const NOT_FOUND_TITLE = 'Invitation not found';
/** The same for an unknown invitation and another account's: nothing here says which. */
export const NOT_FOUND_MESSAGE =
  "This invitation doesn't exist or isn't available for your account.";
export const LOAD_FAILED_TITLE = 'Could not load this invitation';
export const TRY_AGAIN_LABEL = 'Try again';
export const CLOSE_LABEL = 'Close';
export const PENDING_INTRO = "You've been invited to join this trip.";
export const EXPIRED_MESSAGE = 'This invitation has expired.';
export const REVOKED_MESSAGE = 'This invitation was revoked.';
// The backend does not say which account answered (an invitation belongs to a verified email or to a user id), so
// a status read back from the server is described without claiming that this user did it. Only a
// 200 to this user's own accept ("You joined the trip.") proves it.
export const DECLINED_VIEW_MESSAGE = 'This invitation was declined.';
export const ACCEPTED_VIEW_MESSAGE = 'This invitation was already accepted.';
export const JOINED_MESSAGE = 'This invitation was accepted. Check My Trips to find the trip.';
export const GO_TO_MY_TRIPS_LABEL = 'Go to My Trips';
export const GO_TO_MY_TRIPS_HINT = 'Closes the invitation and shows your trips';

/** Actions. The visible words are short; the spoken names say what they act on. */
export const ACCEPT_LABEL = 'Accept';
export const DECLINE_LABEL = 'Decline';
export const ACCEPT_ACCESSIBILITY_LABEL = 'Accept invitation';
export const DECLINE_ACCESSIBILITY_LABEL = 'Decline invitation';
export const DECLINE_CONFIRM_TITLE = 'Decline this invitation?';
export const DECLINE_CONFIRM_DESCRIPTION = "You won't join the trip unless you're invited again.";
export const DECLINE_CONFIRM_LABEL = 'Decline invitation';
export const DECLINE_CANCEL_LABEL = 'Keep invitation';

/** Toasts. The role is the one the server returned, never assumed. */
export const ACCEPTED_TOAST_TITLE = 'You joined the trip';
export const acceptedToastDescription = (role: InvitationRole) =>
  `Your role: ${role === 'OWNER' ? 'Owner' : 'Member'}.`;
export const DECLINED_TOAST_TITLE = 'Invitation declined';

/** After a response whose outcome is unknown: the invitation is read again, never answered again. */
export const CHECKING_MESSAGE = 'Checking whether your response went through...';
// Only what was observed: the read-back shows the invitation as pending, which says nothing about
// whether the earlier request arrived.
export const STILL_PENDING_ACCEPT_MESSAGE =
  'The invitation still looks pending. You can check again or try accepting it.';
export const STILL_PENDING_DECLINE_MESSAGE =
  'The invitation still looks pending. You can check again or try declining it.';
export const ACCEPT_UNCONFIRMED_MESSAGE = "We couldn't confirm whether you joined. Check again.";
export const DECLINE_UNCONFIRMED_MESSAGE =
  "We couldn't confirm whether the invitation was declined. Check again.";
export const CHECK_AGAIN_LABEL = 'Check again';
export const CHECK_AGAIN_ACCESSIBILITY_LABEL = 'Check again whether your response went through';

/** Refusals. */
export const EMAIL_NOT_VERIFIED_MESSAGE =
  'Your email address must be verified to respond to invitations.';
export const EMAIL_NOT_CONFIRMED_MESSAGE =
  "We couldn't confirm your email address for this invitation. Make sure your email is verified.";
export const CANT_VERIFY_MESSAGE = "We can't verify your email right now. Try again later.";
export const TRIP_FULL_MESSAGE =
  'This trip has reached its member limit. The invitation is still pending - try again later.';
export const STATE_CHANGED_MESSAGE =
  "The invitation changed while you were responding. We've refreshed it.";
export const GONE_EXPIRED_MESSAGE = 'This invitation has expired.';
export const GONE_REVOKED_MESSAGE = 'This invitation was revoked.';
export const GONE_DECLINED_MESSAGE = 'This invitation was already declined.';
export const GONE_USED_MESSAGE = 'This invitation was already used.';
export const GONE_GENERIC_MESSAGE = 'This invitation can no longer be used.';
export const BAD_REQUEST_MESSAGE = 'That request could not be processed. Try again.';

export type InviteeAction = 'load' | 'accept' | 'decline';

const isHttp = (error: unknown, status?: number): error is ApiError =>
  error instanceof ApiError &&
  error.kind === 'http' &&
  (status === undefined || error.status === status);

export const isNotFound = (error: unknown): boolean => isHttp(error, 404);
export const isGone = (error: unknown): boolean => isHttp(error, 410);

/**
 * The problem+json the backend answers when its email check fails because of the verification
 * service (`EmailVerificationException.Reason.BAD_RESPONSE` 502 and `.UNAVAILABLE` 503). They carry
 * no machine `code`, so they are told apart by this exact title and detail, which are used for
 * classification only and never shown. Keep in sync with that backend class.
 */
const VERIFICATION_FAILURE_BODY: Record<number, { title: string; detail: string }> = {
  502: { title: 'Bad Gateway', detail: 'Email verification could not be completed.' },
  503: { title: 'Service Unavailable', detail: 'Email verification is temporarily unavailable.' },
};

/**
 * The email check that precedes every invitee request failed because of the verification service,
 * not because of the invitation. The backend raises it before anything is written, so this is a
 * definite refusal and a deliberate second press is safe. Only a 502 / 503 whose problem body is
 * exactly the backend's counts: any other 5xx (a gateway or proxy answer, which can arrive after
 * the backend committed; no body, HTML, other JSON) is an uncertain outcome.
 */
export const isVerificationUnavailable = (error: unknown): boolean => {
  if (!isHttp(error)) return false;
  const known = VERIFICATION_FAILURE_BODY[error.status];
  return known !== undefined && error.title === known.title && error.detail === known.detail;
};

/**
 * The backend's 403 for an email that is not verified carries only a title and a detail (no
 * `code`). It is told apart by that detail, which is used for classification only and never shown;
 * any other 403 gets the neutral wording.
 */
const NOT_VERIFIED_DETAIL = 'A verified email address is required.';

/** The backend's 403 for an email that is not verified (see `NOT_VERIFIED_DETAIL`). */
export const isEmailNotVerified = (error: unknown): boolean =>
  isHttp(error, 403) && error.detail === NOT_VERIFIED_DETAIL;

/** The local throttle's 429 (`VerificationThrottledException`: code `verification_throttled`). */
export const isThrottled = (error: unknown): boolean =>
  isHttp(error, 429) && error.code === 'verification_throttled';

/**
 * What the inbox card says when it cannot be loaded for a reason that is not a plain failure: the
 * account's email is not verified, the invitations are refused, or the email check is down or
 * throttled. `retry` says whether a deliberate Retry makes sense (not for 403: that needs the user
 * to act elsewhere). Anything else (network, timeout, other errors) is `null`: the error banner.
 */
export type InboxNote = { text: string; retry: boolean; waitSeconds?: number };
export function inboxNote(error: unknown): InboxNote | null {
  if (isEmailNotVerified(error)) return { text: INBOX_NOT_VERIFIED_MESSAGE, retry: false };
  if (isHttp(error, 403)) return { text: INBOX_UNAVAILABLE_MESSAGE, retry: false };
  if (isVerificationUnavailable(error)) return { text: INBOX_CANT_CHECK_MESSAGE, retry: true };
  if (isThrottled(error) && isHttp(error)) {
    const seconds = error.retryAfterSeconds;
    return {
      text:
        seconds === undefined
          ? INBOX_CANT_CHECK_MESSAGE
          : `${INBOX_CANT_CHECK_MESSAGE} Try again in ${formatWait(seconds)}.`,
      retry: true,
      waitSeconds: seconds,
    };
  }
  return null;
}

/** What to tell the user about a failed invitee request. Never the server's own text. */
export function describeInviteeError(error: unknown, action: InviteeAction): string {
  if (!isHttp(error)) return describeError(error);
  const { status, code } = error;

  if (status === 400) return BAD_REQUEST_MESSAGE;
  if (status === 403) {
    return isEmailNotVerified(error) ? EMAIL_NOT_VERIFIED_MESSAGE : EMAIL_NOT_CONFIRMED_MESSAGE;
  }
  if (status === 404) return NOT_FOUND_MESSAGE;
  if (status === 409) {
    return code === 'trip_full' && action === 'accept' ? TRIP_FULL_MESSAGE : STATE_CHANGED_MESSAGE;
  }
  if (status === 410) {
    switch (code) {
      case 'invitation_expired':
        return GONE_EXPIRED_MESSAGE;
      case 'invitation_revoked':
        return GONE_REVOKED_MESSAGE;
      case 'invitation_declined':
        return GONE_DECLINED_MESSAGE;
      case 'invitation_already_used':
        return GONE_USED_MESSAGE;
      default:
        return GONE_GENERIC_MESSAGE;
    }
  }
  if (status === 429) {
    return error.retryAfterSeconds === undefined
      ? 'Too many attempts. Try again later.'
      : `Too many attempts. Try again in ${formatWait(error.retryAfterSeconds)}.`;
  }
  if (isVerificationUnavailable(error)) return CANT_VERIFY_MESSAGE;
  return describeError(error);
}
