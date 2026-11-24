export const inviteHref = (tripId: string) =>
  `/trips/${encodeURIComponent(tripId)}/invite` as const;
