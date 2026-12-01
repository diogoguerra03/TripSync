/**
 * What is kept on the device about a creation whose outcome is not known: which operation, and when.
 * Never anything of the request itself. Scoped by account, trip and kind, so no account sees
 * another's.
 */
export type MarkerScope = { userId: string; tripId: string; kind: 'expense' | 'settlement' };

export type Marker = { clientKey: string; createdAt: number };

export type MarkerStorage = {
  /** Oldest first. Rejects when the storage cannot be read. */
  list: (scope: MarkerScope) => Promise<Marker[]>;
  /** Rejects when the marker was not kept. */
  add: (scope: MarkerScope, marker: Marker) => Promise<void>;
  remove: (scope: MarkerScope, clientKey: string) => Promise<void>;
  /** Called after a change, also one made in another tab. Returns the way to stop. */
  subscribe: (listener: () => void) => () => void;
};

export const scopeName = ({ userId, tripId, kind }: MarkerScope) =>
  `tripsync.pending.v1.${userId}.${tripId}.${kind}`;

export const oldestFirst = (a: Marker, b: Marker) =>
  a.createdAt - b.createdAt || (a.clientKey < b.clientKey ? -1 : 1);
