/** Keys of the writes to members, invitations and the trip in the mutation cache. */
export const memberWriteKey = (userId: string | null, tripId: string) =>
  ['member-write', userId, tripId] as const;
export const tripWriteKey = (userId: string | null, tripId: string) =>
  ['trip-write', userId, tripId] as const;
