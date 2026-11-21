import { Ionicons } from '@react-native-vector-icons/ionicons';
import type { ComponentProps } from 'react';
import { View, type ColorValue } from 'react-native';

import { useIsReady } from '@/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/**
 * Decorative icon (Ionicons) that reserves its size and draws the glyph only once the app is ready.
 * The icon library renders an empty glyph on the client's first render but the real glyph on the
 * server, which breaks hydration of the static web export; rendering nothing in both avoids that.
 */
export function Icon({ name, size, color }: { name: IconName; size: number; color: ColorValue }) {
  const isReady = useIsReady();
  return (
    <View
      aria-hidden
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    >
      {isReady ? <Ionicons name={name} size={size} color={color} /> : null}
    </View>
  );
}
