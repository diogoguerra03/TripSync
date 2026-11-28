/** The sizes asked of the provider, per place: about twice the largest the place is drawn. */
export const COVER_SIZES = {
  card: { width: 800, height: 450 },
  tile: { width: 400, height: 225 },
  banner: { width: 800, height: 450 },
  wideBanner: { width: 1600, height: 686 },
} as const;

export type CoverSize = keyof typeof COVER_SIZES;

const SIZING = /^(w|h|fit|crop|auto|q)(=|$)/;

/**
 * The provider's image address asked for at a size, so that originals are never downloaded. Its
 * other parameters (`ixid` among them, which the provider requires) are kept as they are.
 */
export function sizedImageUrl(url: string, size: CoverSize): string {
  const mark = url.indexOf('?');
  const base = mark < 0 ? url : url.slice(0, mark);
  const kept = (mark < 0 ? '' : url.slice(mark + 1))
    .split('&')
    .filter((p) => p !== '' && !SIZING.test(p));
  const { width, height } = COVER_SIZES[size];
  const sizing = [`w=${width}`, `h=${height}`, 'fit=crop', 'auto=format', 'q=75'];
  return `${base}?${[...kept, ...sizing].join('&')}`;
}
