/**
 * The cover photograph of a trip as the backend sends it (a saved one, or a search result), and
 * what of it is trusted. Kept apart from the requests so that `trips.ts` can use it.
 */
export type TripCoverDto = {
  provider: 'UNSPLASH';
  photoId: string;
  /** The provider's own address, shown from there; sizing parameters are added to it. */
  imageUrl: string;
  altText: string | null;
  photographerName: string;
  /** The three links carry the referral parameters already. */
  photographerUrl: string;
  photoUrl: string;
  providerUrl: string;
};

const PHOTO_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_URL = 2000;
const MAX_NAME = 400;

// The exact host followed by "/": no user, port or longer host name can pass. Then visible ASCII
// only, without backslashes (which a browser reads as "/") and fragments.
const IMAGE_URL = /^https:\/\/images\.unsplash\.com\/(?:(?![\\#])[!-~])+$/;
const PAGE_URL = /^https:\/\/unsplash\.com\/(?:(?![\\#])[!-~])*$/;

const matching = (value: unknown, pattern: RegExp): value is string =>
  typeof value === 'string' && value.length <= MAX_URL && pattern.test(value);

/**
 * The cover, or null for anything that is not wholly usable: a missing or unsafe address, no
 * photographer to credit, another provider. A cover is optional, so a bad one never makes its trip
 * unreadable: the trip is simply shown without a photograph. Only the known fields are kept.
 */
export function parseCover(value: unknown): TripCoverDto | null {
  if (typeof value !== 'object' || value === null) return null;
  const c = value as Record<string, unknown>;
  if (
    c.provider !== 'UNSPLASH' ||
    typeof c.photoId !== 'string' ||
    !PHOTO_ID.test(c.photoId) ||
    !matching(c.imageUrl, IMAGE_URL) ||
    typeof c.photographerName !== 'string' ||
    c.photographerName.trim() === '' ||
    c.photographerName.length > MAX_NAME ||
    !matching(c.photographerUrl, PAGE_URL) ||
    !matching(c.photoUrl, PAGE_URL) ||
    !matching(c.providerUrl, PAGE_URL)
  ) {
    return null;
  }
  return {
    provider: 'UNSPLASH',
    photoId: c.photoId,
    imageUrl: c.imageUrl,
    altText: typeof c.altText === 'string' && c.altText.trim() !== '' ? c.altText : null,
    photographerName: c.photographerName,
    photographerUrl: c.photographerUrl,
    photoUrl: c.photoUrl,
    providerUrl: c.providerUrl,
  };
}
