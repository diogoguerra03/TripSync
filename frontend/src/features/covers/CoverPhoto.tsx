import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import type { TripCoverDto } from '@/api/coverData';
import { ExternalLink } from '@/components/ExternalLink';
import { Text } from '@/components/Text';
import { radii, spacing } from '@/theme';

import { sizedImageUrl, type CoverSize } from './coverImage';

/**
 * What can be shown of a cover in one place: the sized address, or null when there is no cover or
 * its image did not load (a photograph can be removed by its author). Another address gets a new
 * chance. The place shows its fallback for null, and no credit: there is no photograph to credit.
 */
export function useCoverPhoto(cover: TripCoverDto | null | undefined, size: CoverSize) {
  const uri = cover ? sizedImageUrl(cover.imageUrl, size) : null;
  const [failed, setFailed] = useState<string | null>(null);
  if (failed !== null && failed !== uri) setFailed(null);
  return { uri: uri === failed ? null : uri, fail: () => setFailed(uri) };
}

/**
 * The photograph, filling the box its parent has already sized (so nothing moves while it loads).
 * Without `alt` it is decoration, hidden from assistive technology.
 */
export function CoverImage({
  uri,
  alt,
  onError,
}: {
  uri: string;
  alt?: string | null;
  onError: () => void;
}) {
  return (
    <Image
      testID="cover-image"
      source={{ uri }}
      resizeMode="cover"
      onError={onError}
      alt={alt ?? ''}
      // react-native-web names the picture from this, not from `alt`.
      accessibilityLabel={alt ?? undefined}
      {...(alt ? null : { 'aria-hidden': true, importantForAccessibility: 'no' as const })}
      style={styles.image}
    />
  );
}

/**
 * "Photo by NAME on Unsplash", required wherever the photograph is shown. Two links of their own,
 * so it must never be placed inside another control. `overlay` gives it a solid light backing, to
 * be read over any photograph.
 */
export function CoverCredit({ cover, overlay }: { cover: TripCoverDto; overlay?: boolean }) {
  return (
    <View style={[styles.credit, overlay && styles.overlay]}>
      <Text variant="caption">Photo by</Text>
      <ExternalLink url={cover.photographerUrl}>{cover.photographerName}</ExternalLink>
      <Text variant="caption">on</Text>
      <ExternalLink url={cover.providerUrl}>Unsplash</ExternalLink>
    </View>
  );
}

const styles = StyleSheet.create({
  image: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  credit: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.xs },
  overlay: {
    maxWidth: '100%',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
  },
});
