/**
 * The server's rules for bookings, for screen tests (`BookingService`, `BookingRules` and their tests
 * are the authority). It keeps the stand-in from allowing what the server would refuse: versions,
 * the route rule, the order of time fields, daylight saving, limits, who may delete, links.
 */
import { ROUTE_CATEGORIES, type BookingDto, type NewBookingInput } from '@/api/bookings';
import { ApiError } from '@/api/client';
import { inServerOrder } from './bookingCache';
import type { MemberDto } from '@/api/collaboration';

export const http = (status: number, code?: string) => new ApiError('http', status, 'x', { code });

const line = (value: string) => value.replace(/\p{Zs}/gu, ' ').trim();

export const member = (userId: string, displayName: string, owner = false): MemberDto => ({
  userId,
  displayName,
  role: owner ? 'OWNER' : 'MEMBER',
  joinedAt: '2026-01-01T00:00:00Z',
});

type Stored = Omit<
  BookingDto,
  'canDelete' | 'durationMinutes' | 'activity' | 'expense' | 'expenseDeleted'
> & {
  creator: string;
  activityId: string | null;
  expenseId: string | null;
};

const KEYS = [
  'provider',
  'confirmationRef',
  'startDate',
  'startTime',
  'startTimeZone',
  'endDate',
  'endTime',
  'endTimeZone',
  'origin',
  'destination',
  'locationName',
  'address',
  'url',
  'notes',
] as const;

/** Fixed winter offsets in minutes: enough for the zones the tests use. */
const OFFSET: Record<string, number> = {
  UTC: 0,
  'Europe/Lisbon': 0,
  'America/New_York': -300,
  'Asia/Tokyo': 540,
  'Europe/Paris': 60,
};
/** A time that does not exist or occurs twice in a zone: the server refuses both. */
const GAP = { zone: 'Europe/Lisbon', date: '2027-03-28', time: '01:30' };
const OVERLAP = { zone: 'Europe/Lisbon', date: '2027-10-31', time: '01:30' };

export function booking(id: string, title: string, extra: Partial<Stored> = {}): Stored {
  return {
    id,
    category: 'OTHER',
    status: 'PLANNED',
    title,
    provider: null,
    confirmationRef: null,
    startDate: null,
    startTime: null,
    startTimeZone: null,
    endDate: null,
    endTime: null,
    endTimeZone: null,
    origin: null,
    destination: null,
    locationName: null,
    address: null,
    url: null,
    notes: null,
    activityId: null,
    expenseId: null,
    version: 0,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    creator: 'user-1',
    ...extra,
  };
}

type Issue = { field: string; code: string; message: string };

export function bookingServer() {
  let next = 0;
  const state = {
    bookings: [] as Stored[],
    members: [] as MemberDto[],
    activities: [] as { id: string; title: string }[],
    expenses: [] as { id: string; title: string; deleted: boolean }[],
    gone: false,
  };

  const reach = (user: string) => {
    if (state.gone || !state.members.some((m) => m.userId === user)) throw http(404);
  };
  const find = (id: string) => {
    const found = state.bookings.find((b) => b.id === id);
    if (!found) throw http(404, 'booking_not_found');
    return found;
  };
  const owns = (user: string) => state.members.some((m) => m.userId === user && m.role === 'OWNER');
  const invalid = (errors: Issue[]) =>
    new ApiError('http', 422, 'Validation failed.', {
      code: 'validation_failed',
      fieldErrors: errors,
    });

  const answer = (b: Stored, user: string): BookingDto => {
    const { creator, activityId, expenseId, ...rest } = b;
    void creator;
    const activity = state.activities.find((a) => a.id === activityId);
    const expense = state.expenses.find((e) => e.id === expenseId);
    const zoned = (d: string | null, t: string | null, z: string | null) => d && t && z;
    let durationMinutes: number | null = null;
    if (
      zoned(b.startDate, b.startTime, b.startTimeZone) &&
      zoned(b.endDate, b.endTime, b.endTimeZone)
    ) {
      const at = (d: string, t: string, z: string) =>
        Date.parse(`${d}T${t}:00Z`) / 60000 - (OFFSET[z] ?? 0);
      durationMinutes =
        at(b.endDate as string, b.endTime as string, b.endTimeZone as string) -
        at(b.startDate as string, b.startTime as string, b.startTimeZone as string);
    }
    return {
      ...rest,
      durationMinutes,
      activity: activity ? { ...activity } : null,
      expense: expense && !expense.deleted ? { id: expense.id, title: expense.title } : null,
      expenseDeleted: Boolean(expense?.deleted),
      canDelete: owns(user) || b.creator === user,
    };
  };

  /** The rules of the result: the server refuses; nothing is silently fixed. */
  const check = (b: Stored) => {
    const errors: Issue[] = [];
    const add = (field: string, code: string) => errors.push({ field, code, message: 'refused' });
    for (const side of ['start', 'end'] as const) {
      const date = b[`${side}Date`];
      const time = b[`${side}Time`];
      const zone = b[`${side}TimeZone`];
      if (time && !date) add(`${side}Time`, 'time_requires_date');
      if (zone && !time) add(`${side}TimeZone`, 'time_zone_requires_time');
      if (zone && !(zone in OFFSET) && !zone.includes('/'))
        add(`${side}TimeZone`, 'invalid_time_zone');
      if (date && time && zone) {
        if (zone === GAP.zone && date === GAP.date && time === GAP.time) {
          add(`${side}Time`, 'nonexistent_local_time');
        }
        if (zone === OVERLAP.zone && date === OVERLAP.date && time === OVERLAP.time) {
          add(`${side}Time`, 'ambiguous_local_time');
        }
      }
    }
    if (b.endDate && !b.startDate) add('endDate', 'end_requires_start');
    if (b.startDate && b.endDate && b.endDate < b.startDate) add('endDate', 'end_before_start');
    if (!ROUTE_CATEGORIES.includes(b.category)) {
      if (b.origin) add('origin', 'not_allowed_for_category');
      if (b.destination) add('destination', 'not_allowed_for_category');
    }
    if (errors.length > 0) throw invalid(errors);
  };
  const linkable = (b: Stored) => {
    if (b.activityId && !state.activities.some((a) => a.id === b.activityId)) {
      throw invalid([{ field: 'activityId', code: 'activity_not_found', message: 'x' }]);
    }
    const expense = state.expenses.find((e) => e.id === b.expenseId);
    if (b.expenseId && (!expense || expense.deleted)) {
      const code = expense ? 'expense_deleted' : 'expense_not_found';
      throw invalid([{ field: 'expenseId', code, message: 'x' }]);
    }
  };

  return {
    state,
    list(user: string) {
      reach(user);
      return state.bookings.map((b) => answer(b, user)).sort(inServerOrder);
    },
    create(user: string, input: NewBookingInput) {
      reach(user);
      if (!input.title || !line(input.title))
        throw invalid([{ field: 'title', code: 'required', message: 'x' }]);
      if (state.bookings.length >= 200) throw http(409, 'booking_limit_reached');
      const made = booking(`booking-${++next}`, line(input.title), {
        category: input.category,
        status: input.status ?? 'PLANNED',
        creator: user,
        activityId: input.activityId ?? null,
        expenseId: input.expenseId ?? null,
      });
      for (const key of KEYS) made[key] = (input[key] ?? null) as never;
      check(made);
      linkable(made);
      state.bookings.push(made);
      return answer(made, user);
    },
    update(user: string, id: string, input: Record<string, unknown> & { version: number }) {
      reach(user);
      const found = find(id);
      if (found.version !== input.version) {
        throw new ApiError('http', 409, 'x', {
          code: 'booking_changed',
          current: answer(found, user),
        });
      }
      const merged: Stored = { ...found };
      for (const [key, value] of Object.entries(input)) {
        if (key === 'version') continue;
        if ((key === 'title' || key === 'category' || key === 'status') && value === null) {
          throw invalid([{ field: key, code: 'must_not_be_null', message: 'x' }]);
        }
        (merged as Record<string, unknown>)[key] = key === 'title' ? line(value as string) : value;
      }
      merged.activityId =
        'activityId' in input ? (input.activityId as string | null) : found.activityId;
      merged.expenseId =
        'expenseId' in input ? (input.expenseId as string | null) : found.expenseId;
      check(merged);
      if (merged.activityId !== found.activityId || merged.expenseId !== found.expenseId) {
        linkable({
          ...merged,
          expenseId: merged.expenseId === found.expenseId ? null : merged.expenseId,
          activityId: merged.activityId === found.activityId ? null : merged.activityId,
        });
      }
      const changed = JSON.stringify(merged) !== JSON.stringify(found);
      if (changed) {
        Object.assign(found, merged, { version: found.version + 1 });
      }
      return answer(found, user);
    },
    remove(user: string, id: string) {
      reach(user);
      const found = find(id);
      if (!owns(user) && found.creator !== user) throw http(403);
      state.bookings = state.bookings.filter((b) => b !== found);
    },
    /** What happens on the server when someone else deletes an activity: bookings are unlinked. */
    deleteActivity(activityId: string) {
      state.activities = state.activities.filter((a) => a.id !== activityId);
      for (const b of state.bookings) {
        if (b.activityId === activityId) {
          b.activityId = null;
          b.version++;
        }
      }
    },
    /** A soft delete: the link stays, flagged, and no version moves. */
    deleteExpense(expenseId: string) {
      const found = state.expenses.find((e) => e.id === expenseId);
      if (found) found.deleted = true;
    },
    /** Another member edits a booking: the version moves. */
    touch(id: string, changes: Partial<Stored>) {
      const found = find(id);
      Object.assign(found, changes, { version: found.version + 1 });
    },
  };
}
