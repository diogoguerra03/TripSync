/** The checklists are a section of the trip's page (`?section=checklists`); its forms are dialogs. */
const trip = (tripId: string) => `/trips/${encodeURIComponent(tripId)}` as const;

export const checklistsHref = (tripId: string) => `${trip(tripId)}?section=checklists` as const;

export const newChecklistHref = (tripId: string) => `${trip(tripId)}/checklists/new` as const;

export const renameChecklistHref = (tripId: string, listId: string) =>
  `${trip(tripId)}/checklists/${encodeURIComponent(listId)}` as const;

export const editItemHref = (tripId: string, listId: string, itemId: string) =>
  `${renameChecklistHref(tripId, listId)}/items/${encodeURIComponent(itemId)}` as const;
