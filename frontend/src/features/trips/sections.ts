/**
 * The sections of a trip's page, chosen by `?section=` in its address. The first one is the page
 * itself and is not written there. A new section is one more entry here.
 */
export const SECTIONS = [
  { value: 'overview', label: 'Overview' },
  { value: 'itinerary', label: 'Itinerary' },
  { value: 'bookings', label: 'Bookings' },
  { value: 'expenses', label: 'Expenses' },
  { value: 'checklists', label: 'Checklists' },
  { value: 'members', label: 'Members' },
] as const;

export type Section = (typeof SECTIONS)[number]['value'];

/** Anything the address says that is not a section means the first one. */
export function parseSection(value: string | string[] | undefined): Section {
  return SECTIONS.find((section) => section.value === value)?.value ?? 'overview';
}
