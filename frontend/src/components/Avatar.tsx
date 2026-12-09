import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors, radii } from '@/theme';

type AvatarProps = {
  initials: string;
  /** Diameter: 30 in the top bar, 40 beside a row of a list, 64 at the head of a profile. */
  size?: 30 | 40 | 64;
};

/** A round initials mark. Decorative: the name is always written beside it. */
export function Avatar({ initials, size = 40 }: AvatarProps) {
  return (
    <View aria-hidden style={[styles.avatar, { width: size, height: size }]}>
      <Text
        variant={size === 64 ? 'heading' : 'label'}
        color="onPrimarySoft"
        numberOfLines={1}
        style={size === 30 && styles.small}
      >
        {initials}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  avatar: {
    flexShrink: 0,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
