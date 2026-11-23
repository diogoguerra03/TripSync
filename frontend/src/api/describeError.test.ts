import { ApiError } from './client';
import {
  DELETE_ACCESSIBLE_MESSAGE,
  DELETE_UNCERTAIN_MESSAGE,
  describeCreateError,
  describeDeleteError,
  describeError,
  describeUpdateError,
  isTripUnavailable,
  isUncertainOutcome,
  TRIP_INACCESSIBLE_MESSAGE,
  TRIP_UNAVAILABLE_MESSAGE,
  UNCERTAIN_OUTCOME_MESSAGE,
  UPDATE_UNCERTAIN_MESSAGE,
} from './describeError';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const http = (status: number) => new ApiError('http', status, 'x');

describe('isUncertainOutcome', () => {
  it.each([
    ['a network error', new ApiError('network', 0, 'x')],
    ['a timeout', new ApiError('timeout', 0, 'x')],
    ['an unreadable 2xx', new ApiError('invalid_response', 201, 'x')],
    ['an unexpected 2xx body', new ApiError('invalid_response', 0, 'x')],
    ['HTTP 500', http(500)],
    ['HTTP 502', http(502)],
    ['HTTP 503', http(503)],
    ['HTTP 504', http(504)],
  ])('%s leaves the outcome unknown', (_label, error) => {
    expect(isUncertainOutcome(error)).toBe(true);
  });

  it.each([
    ['400 (validation)', http(400)],
    ['401', http(401)],
    ['403', http(403)],
    ['404', http(404)],
    ['409', http(409)],
    ['422', http(422)],
    ['429', http(429)],
    ['an expired session', new ApiError('session_expired', 401, 'x')],
    ['a changed session', new ApiError('session_changed', 0, 'x')],
    ['an unrelated error', new Error('x')],
    ['a string', 'boom'],
  ])('%s is a definitive answer', (_label, error) => {
    expect(isUncertainOutcome(error)).toBe(false);
  });
});

describe('describeError', () => {
  it('describes each kind without server internals', () => {
    expect(describeError(new ApiError('network', 0, 'tok-secret'))).toBe(
      'Could not reach the server. Check your connection.',
    );
    expect(describeError(new ApiError('timeout', 0, 'x'))).toMatch(/too long/);
    expect(describeError(new ApiError('session_expired', 401, 'x'))).toMatch(/expired/);
    expect(describeError(new ApiError('session_changed', 0, 'x'))).toMatch(/account changed/);
    expect(describeError(http(503))).toBe('Something went wrong on our side. Try again later.');
    expect(describeError(http(404))).toBe('That could not be found.');
    expect(describeError(http(403))).toBe('You do not have access to that.');
    expect(describeError(http(429))).toMatch(/Too many requests/);
    expect(describeError(new Error('x'))).toBe('Something went wrong. Try again.');
  });
});

describe('describeCreateError', () => {
  it('gives every uncertain outcome the same message', () => {
    const errors = [
      new ApiError('network', 0, 'x'),
      new ApiError('timeout', 0, 'x'),
      http(502),
      http(504),
      new ApiError('invalid_response', 201, 'x'),
    ];
    for (const error of errors) expect(describeCreateError(error)).toBe(UNCERTAIN_OUTCOME_MESSAGE);
    expect(UNCERTAIN_OUTCOME_MESSAGE).toMatch(/Check My Trips before trying again/);
  });

  it('keeps definitive answers apart from it', () => {
    expect(describeCreateError(http(404))).toBe('That could not be found.');
    expect(describeCreateError(http(403))).toBe('You do not have access to that.');
    expect(describeCreateError(http(409))).not.toBe(UNCERTAIN_OUTCOME_MESSAGE);
  });
});

describe('trip write messages', () => {
  it('describeUpdateError: uncertain, 404 and others', () => {
    expect(describeUpdateError(new ApiError('network', 0, 'x'))).toBe(UPDATE_UNCERTAIN_MESSAGE);
    expect(describeUpdateError(http(503))).toBe(UPDATE_UNCERTAIN_MESSAGE);
    expect(describeUpdateError(http(404))).toBe(TRIP_INACCESSIBLE_MESSAGE);
    expect(describeUpdateError(http(429))).toMatch(/Too many requests/);
  });

  it('describeDeleteError: uncertain, 404 and others', () => {
    expect(describeDeleteError(new ApiError('timeout', 0, 'x'))).toBe(DELETE_UNCERTAIN_MESSAGE);
    expect(describeDeleteError(http(404))).toBe(TRIP_INACCESSIBLE_MESSAGE);
    expect(describeDeleteError(http(403))).toMatch(/do not have access/);
  });

  it('never claims a trip was deleted just because the server said 404', () => {
    for (const message of [TRIP_INACCESSIBLE_MESSAGE, TRIP_UNAVAILABLE_MESSAGE]) {
      expect(message).not.toMatch(/was deleted|has been deleted|were deleted/i);
    }
    expect(TRIP_INACCESSIBLE_MESSAGE).toMatch(/may have been deleted/);
  });

  it('isTripUnavailable: 404 and 400 only', () => {
    expect(isTripUnavailable(http(404))).toBe(true);
    expect(isTripUnavailable(http(400))).toBe(true);
    expect(isTripUnavailable(http(500))).toBe(false);
    expect(isTripUnavailable(new ApiError('network', 0, 'x'))).toBe(false);
    expect(isTripUnavailable(new Error('x'))).toBe(false);
  });
});

describe('delete wording', () => {
  it('the message after an unclear delete whose check found the trip never says it failed', () => {
    expect(DELETE_ACCESSIBLE_MESSAGE).toMatch(/still accessible/);
    expect(DELETE_ACCESSIBLE_MESSAGE).toMatch(/may still be in progress/);
    expect(DELETE_ACCESSIBLE_MESSAGE).not.toMatch(/not deleted|failed|was deleted/i);
  });
});
