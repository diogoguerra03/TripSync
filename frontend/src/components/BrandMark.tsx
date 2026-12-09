import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, radii, spacing } from '@/theme';

const WHITE = '#FFFFFF';
const SHADOW = 'rgba(4, 40, 48, 0.5)';

type BrandMarkProps = {
  size?: 'md' | 'lg';
  /**
   * `onPhoto` is white on a translucent disc, for the photographs of the sign-in screens;
   * `default` is the teal tile on a plain surface (the shell).
   */
  surface?: 'default' | 'onPhoto';
};

/**
 * The product's one mark: the compass, plus the name. The name is readable text; the compass is
 * decorative.
 */
export function BrandMark({ size = 'md', surface = 'default' }: BrandMarkProps) {
  const large = size === 'lg';
  const photo = surface === 'onPhoto';
  return (
    <View style={styles.brand}>
      <View style={[photo ? styles.disc : styles.tile, large && styles.large]}>
        <Icon name="compass" size={large ? 26 : 20} color={WHITE} />
      </View>
      <Text
        variant={large ? 'title' : 'heading'}
        accessibilityRole="text"
        style={photo ? [styles.photoText, styles.shadow] : undefined}
      >
        TripSync
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  disc: {
    width: 34,
    height: 34,
    borderRadius: radii.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tile: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  large: { width: 44, height: 44 },
  photoText: { color: WHITE },
  shadow: {
    textShadowColor: SHADOW,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
});
