/**
 * The messages of `GET /trips/{id}/events` and an incremental parser for them. An event never
 * carries data to show: it only says which parts of the trip to read again over REST.
 */
export const AREAS = ['trip', 'members', 'itinerary', 'finance', 'bookings', 'checklists'] as const;
export type Area = (typeof AREAS)[number];

const CLOSE_REASONS = [
  'access_ended',
  'trip_deleted',
  'token_expired',
  'lifetime',
  'server_shutdown',
  'resync',
] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

export type ServerMessage =
  { type: 'ready' } | { type: 'change'; areas: Area[] } | { type: 'closed'; reason: CloseReason };

/** Far above anything the server sends: more means the stream is not what it should be. */
export const MAX_BUFFERED = 16_384;

function json(data: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(data);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Null: nothing to do (an event this app does not know). An unreadable `change` means something
 * changed and it cannot be told what, so everything is read again.
 */
export function interpret(event: string, data: string): ServerMessage | null {
  if (event === 'ready') return { type: 'ready' };
  if (event === 'change') {
    const areas = json(data)?.areas;
    if (!Array.isArray(areas)) return { type: 'change', areas: [...AREAS] };
    const known = AREAS.filter((area) => areas.includes(area));
    return known.length > 0 ? { type: 'change', areas: known } : null;
  }
  if (event === 'closed') {
    const reason = json(data)?.reason;
    // Only a reason that is understood can end access; anything else just reconnects.
    return { type: 'closed', reason: CLOSE_REASONS.find((r) => r === reason) ?? 'resync' };
  }
  return null;
}

/**
 * Server-sent events from text that arrives in any pieces: lines end with LF, CRLF or CR (also
 * split between two pieces), comments and unknown fields are ignored, and an event is delivered at
 * its blank line. Throws when a line or an event grows beyond `MAX_BUFFERED`.
 */
export function createParser(onEvent: (event: string, data: string) => void) {
  let line = '';
  let event = '';
  let data: string[] = [];
  let size = 0;
  let skipLineFeed = false;

  function endLine() {
    const text = line;
    line = '';
    if (text === '') {
      if (data.length > 0) onEvent(event || 'message', data.join('\n'));
      event = '';
      data = [];
      size = 0;
      return;
    }
    if (text.startsWith(':')) return;
    const colon = text.indexOf(':');
    const field = colon < 0 ? text : text.slice(0, colon);
    const value = colon < 0 ? '' : text.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') {
      size += value.length + 1;
      if (size > MAX_BUFFERED) throw new Error('event too large');
      data.push(value);
    }
  }

  return {
    push(chunk: string) {
      for (const char of chunk) {
        if (skipLineFeed) {
          skipLineFeed = false;
          if (char === '\n') continue;
        }
        if (char === '\n' || char === '\r') {
          skipLineFeed = char === '\r';
          endLine();
        } else {
          line += char;
          if (line.length > MAX_BUFFERED) throw new Error('line too long');
        }
      }
    },
  };
}
