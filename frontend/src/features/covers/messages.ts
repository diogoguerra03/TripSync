import { ApiError } from '@/api/client';

export const COVER_SAVED_MESSAGE = 'Cover saved';
export const COVER_REMOVED_MESSAGE = 'Cover removed';
export const NOT_SAVED_MESSAGE = 'That cover is not on the server. You can save again.';
export const NOT_REMOVED_MESSAGE = 'The cover is still on the server. You can remove it again.';
export const COVER_UNREADABLE_MESSAGE =
  "The trip has a cover this app can't read, so the save couldn't be confirmed. You can remove it or choose another photo.";
export const SAVE_UNCERTAIN_MESSAGE =
  "We couldn't confirm what happened to the cover. Check before trying again.";
export const PHOTO_GONE_MESSAGE = "That photo can't be used any more. Choose another one.";

const wait = (seconds: number | undefined) => {
  if (!seconds) return 'in a moment';
  if (seconds < 90) return `in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.ceil(seconds / 60);
  return minutes >= 60 ? 'in about an hour' : `in about ${minutes} minutes`;
};

/** What to say about a refused or failed cover request. Never the server's own words. */
export function describeCoverError(error: unknown, action: 'search' | 'save' | 'remove'): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'cover_search_throttled':
        return `You've made a lot of cover requests. Try again ${wait(error.retryAfterSeconds)}.`;
      case 'cover_search_quota_exhausted':
        return `Cover photos have reached their hourly limit. Try again ${wait(error.retryAfterSeconds)}.`;
      case 'cover_busy':
        return 'Cover photos are busy. Try again in a moment.';
      case 'cover_unavailable':
        return 'Cover photos are unavailable right now.';
      case 'cover_photo_unavailable':
        return PHOTO_GONE_MESSAGE;
    }
    if (error.kind === 'network' || error.kind === 'timeout') {
      return "Couldn't reach TripSync. Check your connection.";
    }
    if (error.kind === 'session_expired') return 'Your session has expired. Please sign in again.';
    if (action === 'search' && error.status === 400) return "That text can't be searched.";
  }
  if (action === 'search') return "The search didn't work. Try again.";
  return action === 'save' ? "The cover wasn't saved. Try again." : "The cover wasn't removed.";
}

/** The trip itself is not there for this account. */
export const isTripLost = (error: unknown) =>
  error instanceof ApiError && error.status === 404 && error.detail === 'Trip not found.';

export const isForbidden = (error: unknown) => error instanceof ApiError && error.status === 403;
