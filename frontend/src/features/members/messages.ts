import { ApiError } from '@/api/client';
import { describeError, isUncertainOutcome } from '@/api/describeError';

import { EMAIL_DELIVERY_AVAILABLE } from './delivery';

/**
 * Every sentence of the collaboration screens that talks about invitations reaching people lives
 * here, so a test can check that none of them claims an email went out or that the invitee can see
 * it. An invitation is recorded in TripSync and the backend only QUEUES a notification email when
 * email is configured: queued is neither delivered nor guaranteed, so these sentences say "we try to
 * email" and never that anything arrived. The invitee's own screens (inbox, accept, decline) are in
 * features/invitations and have their own guard test.
 */
/**
 * An invitation (by email or by username) appears in the invitee's own TripSync inbox, "Pending
 * invitations" on My Trips; nothing is emailed. An email invitation is only seen by an account
 * whose verified email matches, so someone who has not registered yet sees it once they have an
 * account with that email address: the copy says so rather than promising a notification.
 */
export const inviteCreatedMessage = (by: 'email' | 'username') =>
  by === 'username'
    ? 'Invitation created. The recipient can accept it from My Trips. We also try to email them a notification.'
    : 'Invitation created. We try to email them a notification. They can accept it from My Trips once they sign in with this verified email address.';
export const INVITE_RESEND_RECORDED_MESSAGE =
  'Resend recorded. We try to email the notification again, but an email is not guaranteed.';
export const INVITE_HELP_TEXT =
  "Invitations appear in the recipient's TripSync inbox once they sign in with that verified email address or username. We also try to email a notification.";

/** Under the single invitee field: what to type, then the truth about notifications. */
export const INVITEE_HINT = `Enter an email address or TripSync username. ${INVITE_HELP_TEXT}`;
export const INVALID_INVITEE_MESSAGE = 'Enter a valid email address or username.';
export const INVITE_USERNAME_NOT_FOUND_MESSAGE = 'No TripSync user was found with that username.';

export const INVITE_UNCERTAIN_MESSAGE =
  "We couldn't confirm whether the invitation was created. Check the list before trying again.";
export const INVITE_NOT_CREATED_MESSAGE = 'The invitation was not created. You can try again.';
export const RESEND_UNCERTAIN_MESSAGE =
  "We couldn't confirm the send was recorded. The list was refreshed; check it before trying again.";
export const REVOKE_UNCERTAIN_MESSAGE =
  "We couldn't confirm the invitation was revoked. The list was refreshed.";
export const REVOKED_MESSAGE = 'Invitation revoked';

export const PERMISSION_CHANGED_MESSAGE =
  'Your role on this trip has changed. You can no longer manage its invitations.';
/** The manual re-check offered while the invitation list is refused (a 403). */
export const CHECK_AGAIN_LABEL = 'Check again';
export const CHECK_AGAIN_ACCESSIBILITY_LABEL = 'Check again whether you can manage invitations';
export const STILL_NO_ACCESS_MESSAGE = "Still no access to this trip's invitations.";
export const INVITATION_NOT_PENDING_MESSAGE = 'That invitation can no longer be changed.';
export const INVITATION_NOT_RESENDABLE_MESSAGE = "Resend isn't available for this invitation.";
export const INVITATION_GONE_MESSAGE =
  'That invitation could not be found. The list was refreshed.';

/** Toast titles. A failed resend only says the send was not recorded: nothing is ever "sent". */
export const PERMISSION_CHANGED_TITLE = 'Permissions changed';
export const REVOKE_NOT_CONFIRMED_TITLE = 'Revoke not confirmed';
export const RESEND_NOT_CONFIRMED_TITLE = 'Resend not confirmed';
export const REVOKE_FAILED_TITLE = 'Invitation not revoked';
export const RESEND_FAILED_TITLE = 'Send not recorded';

/** The revoke confirmation dialog. */
export const REVOKE_CONFIRM_TITLE = 'Revoke this invitation?';
export const REVOKE_CONFIRM_LABEL = 'Revoke invitation';
export const REVOKE_CANCEL_LABEL = 'Keep invitation';
/** `invitee` is what `formatInviteeIdentity` shows: an email, an @username or a neutral label. */
export const revokeConfirmDescription = (invitee: string) =>
  `${invitee} will no longer be able to join with this invitation.`;

/** Spoken names of the menu items (their visible text is only "Resend" and "Revoke"). */
export const resendLabel = (invitee: string) => `Resend invitation to ${invitee}`;
export const revokeLabel = (invitee: string) => `Revoke invitation for ${invitee}`;
/** The overflow buttons of the rows. */
export const invitationActionsLabel = (invitee: string) => `Invitation actions for ${invitee}`;
export const memberActionsLabel = (name: string) => `Member actions for ${name}`;

/** The Invite dialog. */
export const INVITE_CHECKING_MESSAGE = 'Checking whether the invitation was created...';
export const INVITE_DISCARD_TITLE = 'Discard this invitation?';
export const INVITE_DISCARD_DESCRIPTION = 'What you typed will be lost.';
export const OWNER_ONLY_TITLE = 'Only the owner can invite people';

/** "N seconds", "N minutes" or "N hours", rounded up so that waiting that long is enough. */
export function formatWait(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `${s} ${s === 1 ? 'second' : 'seconds'}`;
  if (s < 3600) {
    const m = Math.ceil(s / 60);
    return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  }
  const h = Math.ceil(s / 3600);
  return `${h} ${h === 1 ? 'hour' : 'hours'}`;
}

function tryAgainIn(error: ApiError, fallback: string): string {
  return error.retryAfterSeconds === undefined
    ? fallback
    : `Try again in ${formatWait(error.retryAfterSeconds)}.`;
}

export type InvitationAction = 'create' | 'resend' | 'revoke' | 'load';

const isHttp = (error: unknown, status?: number): error is ApiError =>
  error instanceof ApiError &&
  error.kind === 'http' &&
  (status === undefined || error.status === status);

/** 403: the account is not (or no longer) the owner of this trip. */
export const isForbidden = (error: unknown) => isHttp(error, 403);

/** Removing a member (owner). Names are display names, never ids or addresses. */
export const REMOVE_CONFIRM_TITLE = 'Remove member?';
export const REMOVE_CONFIRM_LABEL = 'Remove member';
export const REMOVE_CANCEL_LABEL = 'Cancel';
export const removeConfirmDescription = (name: string) =>
  `${name} will lose access to the trip. They can only rejoin through a new invitation.`;
export const removeMemberLabel = (name: string) => `Remove ${name} from the trip`;
export const MEMBER_REMOVED_MESSAGE = 'Member removed';
export const REMOVE_FAILED_TITLE = 'Member not removed';
export const REMOVE_NOT_CONFIRMED_TITLE = 'Removal not confirmed';
export const REMOVE_UNCERTAIN_MESSAGE =
  "We couldn't confirm the member was removed. The list was refreshed.";

/** Handing the trip to a member (owner). Names are display names, never ids or addresses. */
export const TRANSFER_LABEL = 'Transfer ownership';
export const TRANSFER_CONFIRM_TITLE = 'Transfer ownership?';
export const TRANSFER_CANCEL_LABEL = 'Cancel';
export const transferConfirmDescription = (name: string) =>
  `${name} will become the owner of this trip. You'll remain a member and will lose owner-only controls.`;
export const transferOwnershipLabel = (name: string) => `Transfer ownership to ${name}`;
export const OWNERSHIP_TRANSFERRED_MESSAGE = 'Ownership transferred';
export const TRANSFER_FAILED_TITLE = 'Ownership not transferred';
export const TRANSFER_NOT_CONFIRMED_TITLE = 'Transfer not confirmed';
/** A read that still shows the old owner does not prove the transfer failed: it may yet finish. */
export const TRANSFER_STILL_OWNER_MESSAGE =
  "We couldn't confirm the transfer. You're still the owner right now; you can try again.";
export const TRANSFER_UNKNOWN_MESSAGE =
  "We couldn't confirm the transfer. Check who owns the trip before trying again.";

/** Leaving a trip (member). */
export const LEAVE_CONFIRM_TITLE = 'Leave this trip?';
export const LEAVE_CONFIRM_DESCRIPTION =
  "You'll lose access to this trip. To join again, you'll need a new invitation.";
export const LEAVE_LABEL = 'Leave trip';
export const LEAVE_CANCEL_LABEL = 'Cancel';
export const LEFT_MESSAGE = 'You left the trip';
export const LEAVE_FAILED_TITLE = 'You have not left the trip';
/** A read that still works does not prove the leave failed: the server may yet finish it. */
export const LEAVE_STILL_MEMBER_MESSAGE =
  "We couldn't confirm that you left. You still have access right now; you can try again.";
export const LEAVE_UNKNOWN_MESSAGE =
  "We couldn't confirm that you left. Check your connection and try again.";

/** What to tell the owner about a refused removal. Never the server's own text. */
export function describeRemoveError(error: unknown): string {
  if (!isHttp(error)) return describeError(error);
  if (error.status === 403) return 'Your role on this trip has changed.';
  if (error.status === 404) return 'That person is no longer a member, or the trip has changed.';
  if (error.status === 409) return "The trip owner can't be removed.";
  return describeError(error);
}

/** What to tell the owner about a refused transfer: only the status and machine `code` choose. */
export function describeTransferError(error: unknown): string {
  if (!isHttp(error)) return describeError(error);
  const { status, code } = error;
  if (status === 403) return 'Your role on this trip has changed.';
  if (status === 404) {
    return code === 'member_not_found'
      ? 'That person is no longer a member of this trip.'
      : 'This trip is no longer accessible to you. It may have been deleted, or your access may have changed.';
  }
  if (status === 409) {
    return code === 'target_already_owner'
      ? 'That person is already the trip owner.'
      : 'The trip changed while you were working. It was refreshed; try again.';
  }
  return describeError(error);
}

export function describeLeaveError(error: unknown): string {
  if (isHttp(error, 409)) return "The trip owner can't leave the trip.";
  return describeError(error);
}

/** Which identity a new invitation was submitted with. */
export type InviteBy = 'email' | 'username';

/** 404 about the invitee, not the trip: nobody has the username that was submitted. */
export const isUserNotFound = (error: unknown) =>
  isHttp(error, 404) && error.code === 'user_not_found';

/**
 * What to tell the user about a failed collaboration request. Never the server's own text: only
 * the status and the machine `code` choose a sentence, and `Retry-After` supplies the wait.
 * (Uncertain outcomes of writes have their own wording, see `INVITE_UNCERTAIN_MESSAGE` and co.)
 */
export function describeInvitationError(
  error: unknown,
  action: InvitationAction,
  by: InviteBy = 'email',
): string {
  if (!isHttp(error)) return describeError(error);
  const { status, code } = error;

  if (status === 400) {
    if (action !== 'create') {
      return 'That request could not be processed. Reload the page and try again.';
    }
    return by === 'username' ? 'Enter a valid username.' : 'Enter a valid email address.';
  }
  if (status === 403) return PERMISSION_CHANGED_MESSAGE;
  if (status === 404) {
    if (action === 'create' && isUserNotFound(error)) return INVITE_USERNAME_NOT_FOUND_MESSAGE;
    return action === 'create' || action === 'load'
      ? 'This trip is no longer accessible to you. It may have been deleted, or your access may have changed.'
      : INVITATION_GONE_MESSAGE;
  }
  if (status === 409) {
    switch (code) {
      case 'already_member':
        return 'That person is already a member of this trip.';
      case 'already_pending':
        return EMAIL_DELIVERY_AVAILABLE
          ? by === 'username'
            ? 'An invitation to that user is already pending. You can resend it from the list.'
            : 'An invitation to that email is already pending. You can resend it from the list.'
          : by === 'username'
            ? 'An invitation to that user is already pending.'
            : 'An invitation to that email is already pending.';
      case 'trip_full':
        return 'This trip has reached its member limit.';
      case 'invitation_not_pending':
        return INVITATION_NOT_PENDING_MESSAGE;
      case 'invitation_not_resendable':
        return INVITATION_NOT_RESENDABLE_MESSAGE;
      default:
        return 'That invitation changed while you were working. The list was refreshed; try again.';
    }
  }
  if (status === 429) {
    switch (code) {
      case 'username_throttled':
        return `Too many username attempts. ${tryAgainIn(error, 'Try again later.')}`;
      case 'pending_limit_reached':
        return 'Too many pending invitations. Revoke one or wait for some to expire.';
      case 'hourly_limit_reached':
        return `You've reached the hourly invitation limit for this trip. ${tryAgainIn(error, 'Try again later.')}`;
      case 'resend_cooldown':
        return `Please wait before resending this invitation. ${tryAgainIn(error, 'Try again shortly.')}`;
      default:
        return `Too many requests. ${tryAgainIn(error, 'Please wait a moment and try again.')}`;
    }
  }
  return describeError(error);
}

/** Like `describeInvitationError`, for a write: an unclear result gets its action's own sentence. */
export function describeWriteError(error: unknown, action: Exclude<InvitationAction, 'load'>) {
  if (isUncertainOutcome(error)) {
    return action === 'create'
      ? INVITE_UNCERTAIN_MESSAGE
      : action === 'resend'
        ? RESEND_UNCERTAIN_MESSAGE
        : REVOKE_UNCERTAIN_MESSAGE;
  }
  return describeInvitationError(error, action);
}

/** Codes that belong under the invitee field (the form can fix them) rather than in a banner. */
export function isInviteeFieldError(error: unknown): boolean {
  if (!isHttp(error)) return false;
  if (error.status === 400 || isUserNotFound(error)) return true;
  return (
    error.status === 409 && (error.code === 'already_member' || error.code === 'already_pending')
  );
}
