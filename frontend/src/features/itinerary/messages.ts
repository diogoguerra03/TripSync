import { ApiError } from '@/api/client';
import { describeError } from '@/api/describeError';
import { deletedWhileEditing } from '@/features/realtime/messages';

export const CONFLICT_MESSAGE =
  'Another member changed this activity. We reloaded it and kept your edits. Review them before saving again.';
export const CONFLICT_NOT_RELOADED_MESSAGE =
  "Another member changed this activity, but we couldn't reload it. Reload it before saving again.";
export const CHANGED_MESSAGE =
  'This activity has changed since you opened it. Your edits are kept. Review them before saving.';
export const MISSING_MESSAGE = deletedWhileEditing('activity');

export const CREATE_UNCERTAIN_MESSAGE =
  "We couldn't confirm the activity was added. The itinerary was reloaded: check it before adding it again.";
export const CREATE_UNCERTAIN_NOT_RELOADED_MESSAGE =
  "We couldn't confirm the activity was added, and we couldn't reload the itinerary. Check it before adding it again.";

export const SAVE_UNCERTAIN_MESSAGE =
  "We couldn't confirm your changes were saved. The activity was reloaded: review it before saving again.";
export const SAVE_UNCERTAIN_NOT_RELOADED_MESSAGE =
  "We couldn't confirm your changes were saved, and we couldn't reload the activity.";

export const RELOADED_MESSAGE = 'The activity was reloaded.';
export const RELOAD_FAILED_MESSAGE =
  "We couldn't reload the activity. Check your connection and try again.";

export const STATUS_CONFLICT_MESSAGE =
  'Another member changed this activity, so its status was not changed. Check it and try again.';
export const STATUS_UNCERTAIN_MESSAGE =
  "We couldn't confirm the status change. The itinerary was reloaded: check the activity.";
export const STATUS_NOT_RELOADED_MESSAGE =
  "We couldn't confirm what happened, and we couldn't reload the itinerary. Reload it to check.";
export const ALREADY_DELETED_MESSAGE = 'This activity had already been deleted.';
export const DELETE_UNCERTAIN_MESSAGE =
  "We couldn't confirm the deletion. The activity is still there right now.";
export const MOVE_CONFLICT_MESSAGE =
  'Another member changed this activity, so it was not moved. Check it and try again.';
export const MOVE_UNCERTAIN_MESSAGE =
  "We couldn't confirm the activity was moved. The itinerary was reloaded: check it.";
export const CHANGED_WHILE_CHOOSING_MESSAGE =
  'This activity changed while you were choosing a day. Check it and try again.';
export const ORDER_CONFLICT_MESSAGE =
  'Another member changed these activities, so they were not reordered. Check the order and try again.';
export const ORDER_UNCERTAIN_MESSAGE =
  "We couldn't confirm the new order. The itinerary was reloaded: check it.";
export const LIMIT_MESSAGE = 'This trip has reached its limit of 500 activities.';

/** For a request the server refused outright. */
export function describeActivityError(error: unknown): string {
  if (error instanceof ApiError && error.kind === 'http') {
    if (error.code === 'activity_limit_reached') return LIMIT_MESSAGE;
    if (error.status === 400) return error.detail ?? 'The server rejected those values.';
  }
  return describeError(error);
}
