export const invitationHref = (invitationId: string) =>
  `/invitations/${encodeURIComponent(invitationId)}` as const;

/** The existing trip details route (inside the tab navigator). */
export const tripHref = (tripId: string) => `/trips/${encodeURIComponent(tripId)}` as const;
