import type { TripCoverDto } from '@/api/coverData';

/** A cover as the backend answers it, for tests. None of these addresses is ever requested. */
export const coverFixture = (id: string, name = `Author ${id}`): TripCoverDto => ({
  provider: 'UNSPLASH',
  photoId: id,
  imageUrl: `https://images.unsplash.com/photo-${id}?ixid=test-ixid&ixlib=rb-4.1.0`,
  altText: `A view ${id}`,
  photographerName: name,
  photographerUrl: `https://unsplash.com/@${id}?utm_source=tripsync&utm_medium=referral`,
  photoUrl: `https://unsplash.com/photos/${id}?utm_source=tripsync&utm_medium=referral`,
  providerUrl: 'https://unsplash.com/?utm_source=tripsync&utm_medium=referral',
});
