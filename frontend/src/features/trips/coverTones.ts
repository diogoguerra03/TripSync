/**
 * The look of a trip's cover while it has no photograph (or its photograph does not load): a soft
 * background and a slightly deeper ink for the route drawn on it. Three families (teal, blue-grey,
 * sage) in two tints each, so a list of trips reads as one calm set and none of them shouts.
 *
 * The ink is decoration (hidden from assistive technology, never carries text), so it needs no text
 * contrast; it is kept quiet on purpose. The trip's title and details are always drawn on the card's
 * white body, never over the cover.
 */
export type CoverTone = { background: string; ink: string };

export const COVER_TONES: readonly CoverTone[] = [
  { background: '#D6EBEC', ink: '#5E9FA6' }, // teal
  { background: '#DCE5EC', ink: '#7C93A8' }, // blue-grey
  { background: '#DDE9DF', ink: '#7AA085' }, // sage
  { background: '#C8E2E3', ink: '#4F939B' }, // teal, deeper
  { background: '#CFDAE4', ink: '#6C879F' }, // blue-grey, deeper
  { background: '#D0E1D4', ink: '#6A9777' }, // sage, deeper
];

/** The tone for a stored cover color (see `coverColorFor`); the first tone for an unknown color. */
export function coverToneIndex(color: string): number {
  const index = COVER_TONES.findIndex((tone) => tone.background === color);
  return index < 0 ? 0 : index;
}
