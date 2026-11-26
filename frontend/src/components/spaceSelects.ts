import { Platform, type KeyDownEvent } from 'react-native';

/**
 * Web: react-native-web presses only button-like elements with Space, so a `radio` or `tab` would
 * answer Enter alone. Spread on such a Pressable to make Space select it (without scrolling).
 */
export function spaceSelects(select: () => void) {
  if (Platform.OS !== 'web') return {};
  return {
    onKeyDown: (event: KeyDownEvent) => {
      if (event.nativeEvent?.key !== ' ') return;
      event.preventDefault?.();
      select();
    },
  };
}
