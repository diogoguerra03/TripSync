import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors, radii } from '@/theme';

/** A round initials mark. Decorative: the name is always written beside it. */
export function Avatar({ initials }: { initials: string }) {
  return (
    <View aria-hidden style={styles.avatar}>
      <Text variant="label" color="onPrimarySoft" numberOfLines={1}>
        {initials}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 40,
    height: 40,
    flexShrink: 0,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
