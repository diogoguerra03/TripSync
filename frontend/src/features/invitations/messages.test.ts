import { ApiError } from '@/api/client';

import * as messages from './messages';
import {
  describeInviteeError,
  inboxNote,
  isEmailNotVerified,
  isGone,
  isNotFound,
  isThrottled,
  isVerificationUnavailable,
} from './messages';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const http = (status: number, code?: string, retryAfterSeconds?: number, detail?: string) =>
  new ApiError('http', status, 'RAW BACKEND TEXT alice@example.com', {
    detail: detail ?? 'RAW BACKEND TEXT alice@example.com',
    code,
    retryAfterSeconds,
  });

/** The exact problem bodies of the backend's EmailVerificationException (502 / 503). */
const VERIFY_BODY = {
  502: { title: 'Bad Gateway', detail: 'Email verification could not be completed.' },
  503: { title: 'Service Unavailable', detail: 'Email verification is temporarily unavailable.' },
} as const;
const verification = (status: 502 | 503) => new ApiError('http', status, 'x', VERIFY_BODY[status]);

describe('describeInviteeError', () => {
  it.each([
    [404, undefined, 'load', messages.NOT_FOUND_MESSAGE],
    [404, undefined, 'accept', messages.NOT_FOUND_MESSAGE],
    [404, undefined, 'decline', messages.NOT_FOUND_MESSAGE],
    [409, 'trip_full', 'accept', messages.TRIP_FULL_MESSAGE],
    [409, 'invitation_state_changed', 'accept', messages.STATE_CHANGED_MESSAGE],
    [409, 'invitation_state_changed', 'decline', messages.STATE_CHANGED_MESSAGE],
    [409, undefined, 'accept', messages.STATE_CHANGED_MESSAGE],
    [410, 'invitation_expired', 'accept', 'This invitation has expired.'],
    [410, 'invitation_revoked', 'accept', 'This invitation was revoked.'],
    [410, 'invitation_declined', 'accept', 'This invitation was already declined.'],
    [410, 'invitation_already_used', 'decline', 'This invitation was already used.'],
    [410, 'something_else', 'accept', messages.GONE_GENERIC_MESSAGE],
    [400, undefined, 'load', messages.BAD_REQUEST_MESSAGE],
    [502, undefined, 'accept', 'Something went wrong on our side. Try again later.'],
    [503, undefined, 'load', 'Something went wrong on our side. Try again later.'],
    [504, undefined, 'decline', 'Something went wrong on our side. Try again later.'],
    [500, undefined, 'load', 'Something went wrong on our side. Try again later.'],
  ] as const)('%i %s on %s', (status, code, action, expected) => {
    expect(describeInviteeError(http(status, code), action)).toBe(expected);
  });

  it('403 is specific only when the problem detail is the unverified-email one', () => {
    expect(
      describeInviteeError(
        http(403, undefined, undefined, 'A verified email address is required.'),
        'accept',
      ),
    ).toBe(messages.EMAIL_NOT_VERIFIED_MESSAGE);
    expect(describeInviteeError(http(403), 'accept')).toBe(messages.EMAIL_NOT_CONFIRMED_MESSAGE);
    expect(describeInviteeError(new ApiError('http', 403, 'x'), 'load')).toBe(
      messages.EMAIL_NOT_CONFIRMED_MESSAGE,
    );
  });

  it('only the backend verification bodies say the email cannot be verified', () => {
    expect(describeInviteeError(verification(502), 'accept')).toBe(messages.CANT_VERIFY_MESSAGE);
    expect(describeInviteeError(verification(503), 'load')).toBe(messages.CANT_VERIFY_MESSAGE);
  });

  it('429 uses the server Retry-After (rounded up) and falls back without it', () => {
    expect(describeInviteeError(http(429, 'verification_throttled', 7), 'accept')).toBe(
      'Too many attempts. Try again in 7 seconds.',
    );
    expect(describeInviteeError(http(429, 'verification_throttled', 90), 'decline')).toBe(
      'Too many attempts. Try again in 2 minutes.',
    );
    expect(describeInviteeError(http(429, 'verification_throttled'), 'accept')).toBe(
      'Too many attempts. Try again later.',
    );
  });

  it('keeps the shared wording for network and session failures', () => {
    expect(describeInviteeError(new ApiError('network', 0, 'x'), 'accept')).toBe(
      'Could not reach the server. Check your connection.',
    );
    expect(describeInviteeError(new ApiError('session_expired', 401, 'x'), 'accept')).toBe(
      'Your session has expired. Please sign in again.',
    );
    expect(describeInviteeError(new Error('boom'), 'load')).toBe(
      'Something went wrong. Try again.',
    );
  });

  it('never shows what the server wrote, nor an email address', () => {
    const codes = [
      undefined,
      'trip_full',
      'invitation_state_changed',
      'invitation_expired',
      'invitation_revoked',
      'invitation_declined',
      'invitation_already_used',
      'verification_throttled',
    ];
    for (const status of [400, 403, 404, 409, 410, 429, 500, 502, 503]) {
      for (const code of codes) {
        for (const action of ['load', 'accept', 'decline'] as const) {
          expect(describeInviteeError(http(status, code, 5), action)).not.toMatch(
            /RAW BACKEND|alice@/,
          );
        }
      }
    }
  });
});

describe('predicates', () => {
  it('classify by status', () => {
    expect(isNotFound(http(404))).toBe(true);
    expect(isNotFound(http(410))).toBe(false);
    expect(isGone(http(410))).toBe(true);
    expect(isGone(new ApiError('network', 0, 'x'))).toBe(false);
    expect(isVerificationUnavailable(verification(502))).toBe(true);
    expect(isVerificationUnavailable(verification(503))).toBe(true);
    expect(isVerificationUnavailable(http(500))).toBe(false);
    expect(isVerificationUnavailable(new ApiError('network', 0, 'x'))).toBe(false);
  });
});

describe('verification outage classification (exact backend body only)', () => {
  const body = (status: number, title?: string, detail?: string) =>
    new ApiError('http', status, 'x', { title, detail });
  it.each([
    ['no body', body(502)],
    ['no body 503', body(503)],
    ['504', body(504, 'Gateway Timeout', 'Email verification is temporarily unavailable.')],
    ['other detail', body(503, 'Service Unavailable', 'Upstream connect error')],
    ['other title', body(503, 'Oops', 'Email verification is temporarily unavailable.')],
    [
      'detail of the other status',
      body(502, 'Bad Gateway', 'Email verification is temporarily unavailable.'),
    ],
    [
      '500 with a 503 body',
      body(500, 'Service Unavailable', 'Email verification is temporarily unavailable.'),
    ],
    ['network', new ApiError('network', 0, 'x')],
  ])('%s is not a verification outage', (_, error) => {
    expect(isVerificationUnavailable(error)).toBe(false);
  });

  it('inboxNote: 403 verified-email, other 403, outage and throttle are notes; the rest are not', () => {
    const forbidden = new ApiError('http', 403, 'x', {
      detail: 'A verified email address is required.',
    });
    expect(isEmailNotVerified(forbidden)).toBe(true);
    expect(inboxNote(forbidden)).toEqual({
      text: messages.INBOX_NOT_VERIFIED_MESSAGE,
      retry: false,
    });
    expect(inboxNote(http(403))).toEqual({
      text: messages.INBOX_UNAVAILABLE_MESSAGE,
      retry: false,
    });
    expect(inboxNote(verification(503))).toEqual({
      text: messages.INBOX_CANT_CHECK_MESSAGE,
      retry: true,
    });
    expect(isThrottled(http(429, 'verification_throttled', 7))).toBe(true);
    expect(inboxNote(http(429, 'verification_throttled', 7))).toEqual({
      text: "We can't check invitations right now. Try again in 7 seconds.",
      retry: true,
      waitSeconds: 7,
    });
    expect(inboxNote(http(429, 'verification_throttled'))?.text).toBe(
      messages.INBOX_CANT_CHECK_MESSAGE,
    );
    for (const other of [
      http(429),
      http(500),
      http(502),
      http(404),
      new ApiError('network', 0, 'x'),
      new ApiError('timeout', 0, 'x'),
    ]) {
      expect(inboxNote(other)).toBeNull();
    }
  });
});

describe('no false claim of email delivery or visibility', () => {
  // The same guard as the collaboration messages (features/members/messages.test.ts), same words,
  // same allow-list. Nothing was widened for the invitee screens.
  const claim =
    /\b(sent|delivered|emailed|resent|mailed|receive[sd]?|appears?|arrives?|reach(es)?|visible|shared with|shows? up|gets? notified|delivery will|will see|can see|will receive)\b/i;
  const ALLOWED = [
    /will not be notified/gi,
    /email delivery is not available yet/gi,
    /could not reach the server/gi,
  ];
  const violates = (text: string) => claim.test(ALLOWED.reduce((t, a) => t.replace(a, ''), text));

  const apiError = (status: number, code?: string) =>
    new ApiError('http', status, 'x', { code, retryAfterSeconds: 90 });
  const ACTIONS = ['load', 'accept', 'decline'] as const;
  const STATUSES = [400, 403, 404, 409, 410, 429, 500, 502, 503];
  const CODES = [
    undefined,
    'trip_full',
    'invitation_state_changed',
    'invitation_expired',
    'invitation_revoked',
    'invitation_declined',
    'invitation_already_used',
    'verification_throttled',
  ];

  // Every exported function either produces text (with representative arguments here) or is a
  // predicate listed in NOT_TEXT. A new export in neither list fails the test below.
  const SAMPLES: Record<string, () => string[]> = {
    inboxHeading: () => [messages.inboxHeading(1), messages.inboxHeading(12)],
    inboxShowAllLabel: () => [messages.inboxShowAllLabel(5)],
    inboxLoadError: () => [
      messages.inboxLoadError(new ApiError('network', 0, 'x')),
      messages.inboxLoadError(apiError(403)),
      messages.inboxLoadError(apiError(503)),
    ],
    inboxRowLabel: () => [messages.inboxRowLabel('Spring in Lisbon')],
    invitedByText: () => [messages.invitedByText('Ana')],
    expiresText: () => [messages.expiresText('3 Dec 2026, 10:00')],
    expiredText: () => [messages.expiredText('3 Dec 2026, 10:00')],
    acceptedToastDescription: () => [
      messages.acceptedToastDescription('OWNER'),
      messages.acceptedToastDescription('MEMBER'),
    ],
    inboxNote: () =>
      [
        new ApiError('http', 403, 'x', { detail: 'A verified email address is required.' }),
        apiError(403),
        verification(502),
        verification(503),
        apiError(429, 'verification_throttled'),
        new ApiError('http', 429, 'x', { code: 'verification_throttled' }),
        new ApiError('http', 429, 'x', { code: 'verification_throttled', retryAfterSeconds: 90 }),
      ].flatMap((e) => {
        const note = messages.inboxNote(e);
        return note ? [note.text] : [];
      }),
    describeInviteeError: () =>
      STATUSES.flatMap((st) =>
        CODES.flatMap((c) => ACTIONS.map((a) => messages.describeInviteeError(apiError(st, c), a))),
      ).concat(
        [
          verification(502),
          verification(503),
          new ApiError('network', 0, 'x'),
          new ApiError('timeout', 0, 'x'),
          new ApiError('session_expired', 401, 'x'),
          new ApiError('invalid_response', 200, 'x'),
        ].map((e) => messages.describeInviteeError(e, 'accept')),
      ),
  };
  const NOT_TEXT = [
    'isNotFound',
    'isGone',
    'isVerificationUnavailable',
    'isEmailNotVerified',
    'isThrottled',
  ];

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
    const functions = entries.filter(([, v]) => typeof v === 'function').map(([n]) => n);
    expect(functions.sort()).toEqual([...Object.keys(SAMPLES), ...NOT_TEXT].sort());
  });

  it('no message (toast, failure, label, hint, dialog) makes a delivery or visibility claim', () => {
    const texts = allMessages();
    expect(texts.length).toBeGreaterThan(80);
    for (const text of texts) expect([text, violates(text)]).toEqual([text, false]);
  });

  it('the new strings are covered by name', () => {
    expect([...collect().keys()]).toEqual(
      expect.arrayContaining([
        'INBOX_LOADING_MESSAGE',
        'inboxHeading',
        'JOINED_MESSAGE',
        'CHECKING_MESSAGE',
        'TRIP_FULL_MESSAGE',
        'DECLINE_CONFIRM_DESCRIPTION',
        'describeInviteeError',
        'INBOX_NOT_VERIFIED_MESSAGE',
        'INBOX_UNAVAILABLE_MESSAGE',
        'INBOX_CANT_CHECK_MESSAGE',
        'inboxNote',
      ]),
    );
  });

  it('no message names an email address or says more than the server told us', () => {
    for (const text of allMessages()) expect(text).not.toMatch(/@|alice|RAW/i);
  });

  it.each([
    'Invitation sent.',
    'The invitation will appear in the inbox',
    'You have received an invitation',
    'It is visible to you',
    'Shared with Bo',
    'You can see it',
    'Bo gets notified',
    'It arrives shortly',
    'Email delivery is not available yet, but Bo will receive it.',
  ])('the guard catches %p', (bad) => {
    expect(violates(bad)).toBe(true);
  });

  it.each([
    "You've been invited to join this trip.",
    'Pending invitations (3)',
    'You joined the trip.',
    'This invitation was accepted. Check My Trips to find the trip.',
    'This invitation was already accepted.',
    'Verify your email address to manage trip invitations.',
    "We can't check invitations right now. Try again in 7 seconds.",
    'Could not reach the server. Check your connection.',
    messages.STILL_PENDING_ACCEPT_MESSAGE,
    messages.STILL_PENDING_DECLINE_MESSAGE,
  ])('the guard allows %p', (fine) => {
    expect(violates(fine)).toBe(false);
  });
});
