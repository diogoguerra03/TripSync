import { useState } from 'react';
import { Platform, Pressable, StyleSheet } from 'react-native';

import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

/**
 * Moves focus to the page's main content: the first `main` that is on screen (screens that stay
 * mounted behind the current one are hidden).
 */
export function focusMain(root: Document) {
  const main = Array.from(root.querySelectorAll<HTMLElement>('main, [role="main"]')).find(
    (element) =>
      element.getClientRects().length > 0 && !element.closest('[inert], [aria-hidden="true"]'),
  );
  if (!main) return;
  main.setAttribute('tabindex', '-1');
  main.focus();
}

/**
 * Web: "Skip to main content", for keyboards, ahead of the navigation. Out of sight until it has
 * the focus. Nothing on native.
 */
export function SkipLink() {
  const [focused, setFocused] = useState(false);
  if (Platform.OS !== 'web') return null;
  return (
    <Pressable
      // A button, not a link: react-native-web never presses a link that has no address from
      // the keyboard, which is the only way here.
      accessibilityRole="button"
      onPress={() => focusMain(document)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={focused ? styles.shown : styles.hidden}
    >
      <Text variant="label" color="onPrimarySoft">
        Skip to main content
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hidden: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  shown: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.primarySoft,
    cursor: 'pointer',
  },
});
