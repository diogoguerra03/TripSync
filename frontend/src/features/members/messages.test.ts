import { ApiError } from '@/api/client';

import * as messages from './messages';
import {
  describeInvitationError,
  describeWriteError,
  formatWait,
  inviteCreatedMessage,
  INVITE_HELP_TEXT,
  INVITE_RESEND_RECORDED_MESSAGE,
  INVITE_UNCERTAIN_MESSAGE,
  INVITATION_GONE_MESSAGE,
  INVITATION_NOT_PENDING_MESSAGE,
  isInviteeFieldError,
  PERMISSION_CHANGED_MESSAGE,
  RESEND_UNCERTAIN_MESSAGE,
  REVOKE_UNCERTAIN_MESSAGE,
} from './messages';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const http = (status: number, code?: string, retryAfterSeconds?: number) =>
  new ApiError('http', status, 'RAW BACKEND TEXT alice@example.com', {
    detail: 'RAW BACKEND TEXT alice@example.com',
    code,
    retryAfterSeconds,
  });

describe('describeInvitationError', () => {
  it.each([
    [409, 'already_member', 'create', 'That person is already a member of this trip.'],
    [
      409,
      'already_pending',
      'create',
      'An invitation to that email is already pending. You can resend it from the list.',
    ],
    [409, 'trip_full', 'create', 'This trip has reached its member limit.'],
    [409, 'invitation_not_pending', 'revoke', INVITATION_NOT_PENDING_MESSAGE],
    [409, 'invitation_not_pending', 'resend', 'That invitation can no longer be changed.'],
    [409, 'invitation_not_resendable', 'resend', "Resend isn't available for this invitation."],
    [
      429,
      'pending_limit_reached',
      'create',
      'Too many pending invitations. Revoke one or wait for some to expire.',
    ],
    [403, undefined, 'create', PERMISSION_CHANGED_MESSAGE],
    [403, undefined, 'load', PERMISSION_CHANGED_MESSAGE],
    [404, undefined, 'revoke', INVITATION_GONE_MESSAGE],
    [404, undefined, 'resend', INVITATION_GONE_MESSAGE],
    [
      404,
      undefined,
      'create',
      'This trip is no longer accessible to you. It may have been deleted, or your access may have changed.',
    ],
    [400, undefined, 'create', 'Enter a valid email address.'],
    [500, undefined, 'create', 'Something went wrong on our side. Try again later.'],
  ] as const)('%i %s on %s', (status, code, action, expected) => {
    expect(describeInvitationError(http(status, code), action)).toBe(expected);
  });

  it('uses the server Retry-After for the hourly limit and the resend cooldown', () => {
    expect(describeInvitationError(http(429, 'hourly_limit_reached', 1500), 'create')).toBe(
      "You've reached the hourly invitation limit for this trip. Try again in 25 minutes.",
    );
    expect(describeInvitationError(http(429, 'resend_cooldown', 42), 'resend')).toBe(
      'Please wait before resending this invitation. Try again in 42 seconds.',
    );
  });

  it('falls back to generic wording without Retry-After', () => {
    expect(describeInvitationError(http(429, 'hourly_limit_reached'), 'resend')).toMatch(
      /Try again later\.$/,
    );
    expect(describeInvitationError(http(429, 'resend_cooldown'), 'resend')).toMatch(
      /Try again shortly\.$/,
    );
    expect(describeInvitationError(http(429), 'resend')).toMatch(/^Too many requests\./);
  });

  it('an unknown 409 code asks to try again after the refresh', () => {
    expect(describeInvitationError(http(409, 'invitation_state_changed'), 'revoke')).toMatch(
      /list was refreshed/,
    );
    expect(describeInvitationError(http(409), 'create')).toMatch(/list was refreshed/);
  });

  it('keeps the wording of the shared errors for network and session failures', () => {
    expect(describeInvitationError(new ApiError('network', 0, 'x'), 'create')).toBe(
      'Could not reach the server. Check your connection.',
    );
    expect(describeInvitationError(new ApiError('session_expired', 401, 'x'), 'resend')).toBe(
      'Your session has expired. Please sign in again.',
    );
    expect(describeInvitationError(new Error('boom'), 'revoke')).toBe(
      'Something went wrong. Try again.',
    );
  });

  it('never shows what the server wrote, nor an email address', () => {
    const codes = [undefined, 'already_member', 'already_pending', 'trip_full', 'x'];
    for (const status of [400, 403, 404, 409, 429, 500]) {
      for (const code of codes) {
        for (const action of ['create', 'resend', 'revoke', 'load'] as const) {
          const text = describeInvitationError(http(status, code, 5), action);
          expect(text).not.toMatch(/RAW BACKEND|alice@/);
        }
      }
    }
  });
});

describe('describeWriteError', () => {
  it.each([
    [new ApiError('network', 0, 'x')],
    [new ApiError('timeout', 0, 'x')],
    [new ApiError('http', 503, 'x')],
    [new ApiError('invalid_response', 201, 'x')],
  ])('an unclear result gets the sentence of its action (%#)', (error) => {
    expect(describeWriteError(error, 'create')).toBe(INVITE_UNCERTAIN_MESSAGE);
    expect(describeWriteError(error, 'resend')).toBe(RESEND_UNCERTAIN_MESSAGE);
    expect(describeWriteError(error, 'revoke')).toBe(REVOKE_UNCERTAIN_MESSAGE);
  });

  it('a definite refusal is described as usual', () => {
    expect(describeWriteError(http(409, 'trip_full'), 'create')).toBe(
      'This trip has reached its member limit.',
    );
  });
});

describe('invite by username', () => {
  it.each([
    [400, undefined, 'Enter a valid username.'],
    [404, 'user_not_found', 'No TripSync user was found with that username.'],
    [
      409,
      'already_pending',
      'An invitation to that user is already pending. You can resend it from the list.',
    ],
    [409, 'already_member', 'That person is already a member of this trip.'],
    [409, 'trip_full', 'This trip has reached its member limit.'],
    [
      429,
      'pending_limit_reached',
      'Too many pending invitations. Revoke one or wait for some to expire.',
    ],
    [500, undefined, 'Something went wrong on our side. Try again later.'],
  ] as const)('%i %s', (status, code, expected) => {
    expect(describeInvitationError(http(status, code), 'create', 'username')).toBe(expected);
  });

  it('keeps the username throttle apart from the trip send limit', () => {
    expect(describeInvitationError(http(429, 'username_throttled', 42), 'create', 'username')).toBe(
      'Too many username attempts. Try again in 42 seconds.',
    );
    expect(describeInvitationError(http(429, 'username_throttled'), 'create', 'username')).toBe(
      'Too many username attempts. Try again later.',
    );
    expect(
      describeInvitationError(http(429, 'hourly_limit_reached', 60), 'create', 'username'),
    ).toMatch(/hourly invitation limit/);
  });

  it('a 404 without that code is still about the trip', () => {
    expect(describeInvitationError(http(404), 'create', 'username')).toMatch(
      /no longer accessible/,
    );
  });
});

describe('isInviteeFieldError', () => {
  it('is true for 400, an unknown username and the duplicate 409s only', () => {
    expect(isInviteeFieldError(http(400))).toBe(true);
    expect(isInviteeFieldError(http(404, 'user_not_found'))).toBe(true);
    expect(isInviteeFieldError(http(404))).toBe(false);
    expect(isInviteeFieldError(http(409, 'already_member'))).toBe(true);
    expect(isInviteeFieldError(http(409, 'already_pending'))).toBe(true);
    expect(isInviteeFieldError(http(409, 'trip_full'))).toBe(false);
    expect(isInviteeFieldError(http(429, 'username_throttled'))).toBe(false);
    expect(isInviteeFieldError(http(429, 'hourly_limit_reached'))).toBe(false);
    expect(isInviteeFieldError(new ApiError('network', 0, 'x'))).toBe(false);
  });
});

describe('formatWait', () => {
  it.each([
    [1, '1 second'],
    [42, '42 seconds'],
    [59.2, '1 minute'],
    [60, '1 minute'],
    [61, '2 minutes'],
    [1500, '25 minutes'],
    [3599, '60 minutes'],
    [3600, '1 hour'],
    [7300, '3 hours'],
    [0, '1 second'],
    [-5, '1 second'],
  ])('%p -> %p', (seconds, text) => {
    expect(formatWait(seconds)).toBe(text);
  });
});

describe('no false claim of email delivery', () => {
  // Affirmative claims of delivery, and of the invitee seeing or receiving it (the notifier sends
  // nothing and the invitee inbox is not implemented yet).
  const claim =
    /\b(sent|delivered|emailed|resent|mailed|receive[sd]?|appears?|arrives?|reach(es)?|visible|shared with|shows? up|gets? notified|delivery will|will see|can see|will receive)\b/i;
  // The only negative statements that are allowed to stay; they are removed before the check.
  // ("Could not reach the server" is the shared network error: about our API, not the invitee.)
  const ALLOWED = [
    /will not be notified/gi,
    /could not reach the server/gi,
    // Verified: every pending invitation (email or username) is listed in the invitee's own
    // TripSync inbox ("Pending invitations" on My Trips); no email or push is sent.
    /appear in the recipient's tripsync inbox/gi,
    /the recipient can accept it from my trips/gi,
    /they can accept it from my trips/gi,
    /an email is not guaranteed/gi,
  ];
  const violates = (text: string) => claim.test(ALLOWED.reduce((t, a) => t.replace(a, ''), text));

  const EMAIL = 'a@b.co';
  const apiError = (status: number, code?: string) =>
    new ApiError('http', status, 'x', { code, retryAfterSeconds: 90 });
  const ACTIONS = ['create', 'resend', 'revoke', 'load'] as const;
  const STATUSES = [400, 403, 404, 409, 429, 500];
  const CODES = [
    undefined,
    'already_member',
    'already_pending',
    'hourly_limit_reached',
    'resend_cooldown',
    'user_not_found',
    'username_throttled',
  ];

  // Every exported function either produces text (with representative arguments here) or is a
  // predicate listed in NOT_TEXT. A new export in neither list fails the test below.
  const SAMPLES: Record<string, () => string[]> = {
    removeConfirmDescription: () => [messages.removeConfirmDescription('Bo')],
    removeMemberLabel: () => [messages.removeMemberLabel('Bo')],
    describeRemoveError: () => STATUSES.map((st) => messages.describeRemoveError(apiError(st))),
    describeLeaveError: () => STATUSES.map((st) => messages.describeLeaveError(apiError(st))),
    transferConfirmDescription: () => [messages.transferConfirmDescription('Bo')],
    transferOwnershipLabel: () => [messages.transferOwnershipLabel('Bo')],
    describeTransferError: () =>
      STATUSES.flatMap((st) =>
        [undefined, 'member_not_found', 'target_already_owner'].map((c) =>
          messages.describeTransferError(apiError(st, c)),
        ),
      ),
    revokeConfirmDescription: () => [messages.revokeConfirmDescription(EMAIL)],
    invitationActionsLabel: () => [messages.invitationActionsLabel(EMAIL)],
    memberActionsLabel: () => [messages.memberActionsLabel('Bo')],
    resendLabel: () => [messages.resendLabel(EMAIL)],
    revokeLabel: () => [messages.revokeLabel(EMAIL)],
    inviteCreatedMessage: () => [
      messages.inviteCreatedMessage('email'),
      messages.inviteCreatedMessage('username'),
    ],
    formatWait: () => [1, 42, 90, 1500, 7300].map(messages.formatWait),
    describeInvitationError: () =>
      STATUSES.flatMap((st) =>
        CODES.flatMap((c) =>
          ACTIONS.flatMap((a) =>
            (['email', 'username'] as const).map((by) =>
              messages.describeInvitationError(apiError(st, c), a, by),
            ),
          ),
        ),
      ),
    describeWriteError: () =>
      [
        new ApiError('network', 0, 'x'),
        new ApiError('timeout', 0, 'x'),
        apiError(409, 'trip_full'),
      ].flatMap((e) =>
        (['create', 'resend', 'revoke'] as const).map((a) => messages.describeWriteError(e, a)),
      ),
  };
  const NOT_TEXT = ['isForbidden', 'isInviteeFieldError', 'isUserNotFound'];

  // The texts of every exported string and (sampled) function, by export name.
  function collect(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const [name, value] of Object.entries(messages)) {
      if (typeof value === 'string') out.set(name, [value]);
      else if (typeof value === 'function') {
        if (NOT_TEXT.includes(name)) continue;
        const sample = SAMPLES[name];
        if (!sample) throw new Error(`messages.${name} has no representative sample in this test`);
        out.set(name, sample());
      }
    }
    return out;
  }
  const allMessages = () => [...collect().values()].flat();

  it('the guard covers every exported string and text function (a new one cannot be skipped)', () => {
    const entries = Object.entries(messages);
    const textKeys = entries
      .filter(
        ([n, v]) => typeof v === 'string' || (typeof v === 'function' && !NOT_TEXT.includes(n)),
      )
      .map(([n]) => n)
      .sort();
    const collected = collect();
    expect([...collected.keys()].sort()).toEqual(textKeys);
    for (const [name, texts] of collected) {
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) {
        expect([name, typeof text, text.trim().length > 0]).toEqual([name, 'string', true]);
      }
    }
    // Every function is either sampled or declared not to produce text.
    const functions = entries.filter(([, v]) => typeof v === 'function').map(([n]) => n);
    expect(functions.sort()).toEqual([...Object.keys(SAMPLES), ...NOT_TEXT].sort());
  });

  it('success messages and help text say where the invitation appears and that no email is sent', () => {
    expect(inviteCreatedMessage('username')).toBe(
      'Invitation created. The recipient can accept it from My Trips. We also try to email them a notification.',
    );
    // An email invitation is only seen by an account with that verified email: someone who has not
    // registered yet cannot accept it from My Trips until they have one.
    expect(inviteCreatedMessage('email')).toBe(
      'Invitation created. We try to email them a notification. They can accept it from My Trips once they sign in with this verified email address.',
    );
    expect(INVITE_RESEND_RECORDED_MESSAGE).toBe(
      'Resend recorded. We try to email the notification again, but an email is not guaranteed.',
    );
    expect(INVITE_HELP_TEXT).toBe(
      "Invitations appear in the recipient's TripSync inbox once they sign in with that verified email address or username. We also try to email a notification.",
    );
    expect(messages.RESEND_FAILED_TITLE).toBe('Send not recorded');
  });

  it('no message (success, failure, title, label, hint) makes a delivery claim', () => {
    for (const text of allMessages()) expect([text, violates(text)]).toEqual([text, false]);
  });

  it('the new Check again strings are under the guard', () => {
    const keys = [...collect().keys()];
    expect(keys).toEqual(
      expect.arrayContaining([
        'CHECK_AGAIN_LABEL',
        'CHECK_AGAIN_ACCESSIBILITY_LABEL',
        'STILL_NO_ACCESS_MESSAGE',
      ]),
    );
  });

  it.each([
    'Invitation sent.',
    'It was delivered',
    'Emailed to bo',
    'Resent!',
    'The invitation will appear in the app',
    'The invitee will receive it',
    'The invitee receives an email',
    'Bo can receive it soon',
    'It arrives shortly',
    'The invitation arrive soon',
    'It reaches Bo',
    'This will reach them',
    'Shared with Bo',
    'The invitation is shared with the invitee',
    'Delivery will happen soon',
    'Bo will see it',
    'Bo can see the invitation',
    'It shows up in their inbox',
    'Bo gets notified',
    'Bo get notified by email',
    'The invitation is visible to Bo',
    // An allowed phrase next to a claim is still a claim.
    'The recipient can accept it from My Trips, and Bo will receive it.',
  ])('the guard catches %p', (bad) => {
    expect(violates(bad)).toBe(true);
  });

  it.each([
    'Email delivery is not available yet.',
    'Invitation created. Email delivery is not available yet.',
    'The invitation is recorded in TripSync. Email delivery is not available yet, so the invitee will not be notified.',
    'The invitee will not be notified.',
    'Send not recorded',
    'This trip has reached its member limit.',
    'Check again',
  ])('the guard allows %p', (ok) => {
    expect(violates(ok)).toBe(false);
  });
});
