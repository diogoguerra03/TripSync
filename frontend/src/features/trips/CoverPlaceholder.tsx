import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { spacing } from '@/theme';

import { COVER_TONES, coverToneIndex } from './coverTones';

/** Which small drawing a trip gets: the same trip always gets the same one. */
const DRAWINGS = ['route', 'pin', 'trail'] as const;

type Props = {
  /** The trip's cover color (`Trip.coverColor`): it picks both the tone and the drawing. */
  color: string;
  /** Where the drawing sits: in the middle (a card), or at the start (to leave room for a button). */
  align?: 'center' | 'start';
};

/**
 * The cover of a trip without a photograph: a soft tone with a quiet route or place drawn in it,
 * made of the app's own icons and a few dashes (no image, so nothing is requested and nothing
 * loads late). It fills the box its parent has sized, and is decoration only.
 */
export function CoverPlaceholder({ color, align = 'center' }: Props) {
  const index = coverToneIndex(color);
  const tone = COVER_TONES[index];
  // The family (teal, blue-grey, sage) and the drawing vary independently: the deeper tint of a
  // family gets another drawing than its lighter one.
  const drawing = DRAWINGS[(index + Math.floor(index / DRAWINGS.length)) % DRAWINGS.length];
  const ink = tone.ink;

  return (
    <View
      aria-hidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.fill,
        { backgroundColor: tone.background },
        align === 'start' ? styles.start : styles.center,
      ]}
    >
      {drawing === 'route' ? (
        <View style={styles.row}>
          <Icon name="location-outline" size={22} color={ink} />
          <Dashes ink={ink} />
          <Icon name="airplane" size={26} color={ink} />
          <Dashes ink={ink} />
          <Icon name="flag-outline" size={22} color={ink} />
        </View>
      ) : drawing === 'pin' ? (
        <View style={styles.row}>
          <Dashes ink={ink} />
          <View style={[styles.ring, { borderColor: ink }]}>
            <Icon name="location" size={24} color={ink} />
          </View>
          <Dashes ink={ink} />
        </View>
      ) : (
        <View style={styles.row}>
          <Dot ink={ink} />
          <Dashes ink={ink} />
          <Dot ink={ink} />
          <Dashes ink={ink} />
          <Icon name="navigate" size={22} color={ink} />
        </View>
      )}
    </View>
  );
}

function Dashes({ ink }: { ink: string }) {
  return <View style={[styles.dashes, { borderColor: ink }]} />;
}

function Dot({ ink }: { ink: string }) {
  return <View style={[styles.dot, { backgroundColor: ink }]} />;
}

const styles = StyleSheet.create({
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center' },
  center: { alignItems: 'center' },
  start: { alignItems: 'flex-start', paddingLeft: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, maxWidth: '100%' },
  dashes: {
    width: 36,
    flexShrink: 1,
    borderTopWidth: 2,
    borderStyle: 'dashed',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  ring: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
