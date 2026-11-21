import { Image, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { radii, spacing } from '@/theme';

const WIDE_PHOTO = require('../../../assets/images/auth/auth-wide.jpg');
const MOBILE_PHOTO = require('../../../assets/images/auth/auth-mobile.jpg');

export const TAGLINE = 'Plan together. Travel better.';
const SUPPORTING = 'Shared itineraries and one map for the whole group.';

/** Deep teal (a darkened colors.primary) used for the legibility overlay on the photo. */
const SCRIM = '4, 40, 48';
const WHITE = '#FFFFFF';

/** Wordmark: compass badge plus the product name. Readable text, decorative icon. */
export function BrandMark({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const large = size === 'lg';
  return (
    <View style={styles.brand}>
      <View style={[styles.badge, large && styles.badgeLarge]}>
        <Icon name="compass" size={large ? 26 : 20} color={WHITE} />
      </View>
      <Text
        variant={large ? 'title' : 'heading'}
        accessibilityRole="text"
        style={[styles.brandText, styles.shadow]}
      >
        TripSync
      </Text>
    </View>
  );
}

/**
 * Decorative photo, hidden from assistive tech: nothing is conveyed by the image alone. An `alt`
 * prop makes RN force `accessible`, so hiding relies on aria-hidden / importantForAccessibility.
 */
function Photo({ wide }: { wide: boolean }) {
  return (
    <Image
      source={wide ? WIDE_PHOTO : MOBILE_PHOTO}
      testID="auth-photo"
      alt=""
      importantForAccessibility="no"
      aria-hidden
      style={[StyleSheet.absoluteFill, styles.photo]}
    />
  );
}

type ScrimStop = readonly [alpha: number, position: string];

/**
 * Dark teal gradient laid over the photo so white text stays legible. Positions are CSS lengths:
 * use pixels when the scrim must cover a fixed text block regardless of the panel height. When
 * `height` is set the scrim covers only the top of its parent.
 */
export function Scrim({ stops, height }: { stops: readonly ScrimStop[]; height?: number }) {
  const gradient = stops.map(([alpha, at]) => `rgba(${SCRIM}, ${alpha}) ${at}`).join(', ');
  return (
    <View
      style={[
        height === undefined ? StyleSheet.absoluteFill : styles.scrimTop,
        {
          height,
          pointerEvents: 'none',
          backgroundImage: `linear-gradient(to bottom, ${gradient})`,
        },
      ]}
    />
  );
}

/** Pixel scrim behind the wide panel's text block (about 340px tall at most). */
export const PANEL_SCRIM_STOPS: readonly ScrimStop[] = [
  [0.7, '0px'],
  [0.6, '320px'],
  [0.3, '420px'],
  [0, '520px'],
];
export const PANEL_SCRIM_HEIGHT = 520;
const HEADER_SCRIM_STOPS: readonly ScrimStop[] = [
  [0.7, '0%'],
  [0.4, '55%'],
  [0.8, '100%'],
];

/** Panel height under which the supporting copy is dropped and the tagline shrinks. */
export const PANEL_COMPACT_HEIGHT = 560;

/**
 * Edge-to-edge photo panel for wide screens: wordmark, tagline and supporting copy flow top left
 * over the calm sky. `height` is the window height; short windows drop the supporting copy so
 * nothing is clipped.
 */
export function AuthHeroPanel({
  height,
  insetTop = 0,
  insetLeft = 0,
}: {
  height: number;
  insetTop?: number;
  insetLeft?: number;
}) {
  const compact = height < PANEL_COMPACT_HEIGHT;
  return (
    <View style={styles.panel}>
      <Photo wide />
      <Scrim stops={PANEL_SCRIM_STOPS} height={PANEL_SCRIM_HEIGHT} />
      <View
        style={[
          styles.panelContent,
          {
            paddingTop: Math.max(insetTop, 0) + (compact ? spacing.xl : spacing.xxl),
            paddingLeft: Math.max(insetLeft, 0) + spacing.xxxl,
          },
        ]}
      >
        <BrandMark size="lg" />
        <Text
          variant="display"
          accessibilityRole="text"
          style={[styles.panelTagline, compact && styles.panelTaglineCompact, styles.shadow]}
        >
          {TAGLINE.replace('. ', '.\n')}
        </Text>
        {compact ? null : <Text style={styles.panelSupporting}>{SUPPORTING}</Text>}
      </View>
    </View>
  );
}

/** Compact photo header for phones. `showTagline` is off on small screens and with the keyboard up. */
export function AuthHeroHeader({
  height,
  topInset,
  showTagline,
}: {
  height: number;
  topInset: number;
  showTagline: boolean;
}) {
  return (
    <View style={[styles.header, { height }]}>
      <Photo wide={false} />
      <Scrim stops={HEADER_SCRIM_STOPS} />
      <View style={[styles.headerContent, { paddingTop: topInset + spacing.md }]}>
        <BrandMark />
        {showTagline ? (
          <Text
            variant="heading"
            accessibilityRole="text"
            style={[styles.headerTagline, styles.shadow]}
          >
            {TAGLINE}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  photo: { width: '100%', height: '100%', objectFit: 'cover' },
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  badge: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeLarge: { width: 44, height: 44 },
  brandText: { color: WHITE },
  shadow: {
    textShadowColor: `rgba(${SCRIM}, 0.5)`,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },

  scrimTop: { position: 'absolute', top: 0, left: 0, right: 0 },
  panel: { flex: 55, overflow: 'hidden', backgroundColor: `rgb(${SCRIM})` },
  panelContent: { paddingRight: spacing.xxxl, gap: spacing.xl, maxWidth: 560 + spacing.xxxl * 2 },
  panelTagline: { color: WHITE, fontSize: 44, lineHeight: 52 },
  panelTaglineCompact: { fontSize: 32, lineHeight: 40 },
  panelSupporting: { color: WHITE, fontSize: 18, lineHeight: 28 },

  header: { overflow: 'hidden', backgroundColor: `rgb(${SCRIM})` },
  headerContent: { flex: 1, paddingHorizontal: spacing.xl, gap: spacing.sm },
  headerTagline: { color: WHITE, marginTop: 'auto', paddingBottom: spacing.xxl },
});
