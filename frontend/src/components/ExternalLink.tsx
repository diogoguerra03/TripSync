import { Linking, Platform, StyleSheet } from 'react-native';

import { Text } from '@/components/Text';

/**
 * Opens a page outside the app from a control that is not a link (a menu option). Must be called
 * from the press itself, or a browser blocks the new tab.
 */
export function openExternal(url: string): void {
  if (Platform.OS === 'web') window.open(url, '_blank', 'noopener,noreferrer');
  else void Linking.openURL(url).catch(() => {});
}

/**
 * A link out of the app, as a line of caption text. On the web it is a real anchor (new tab,
 * keyboard, context menu); on native a press opens the browser.
 */
export function ExternalLink({ url, children }: { url: string; children: string }) {
  // react-native-web renders `href` as an <a>; React Native's own types do not know it.
  const target =
    Platform.OS === 'web'
      ? ({ href: url, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } } as object)
      : { onPress: () => void Linking.openURL(url).catch(() => {}) };
  return (
    <Text variant="caption" color="primary" role="link" style={styles.link} {...target}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({ link: { textDecorationLine: 'underline' } });
