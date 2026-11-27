import { useContext, useEffect, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { ToastInternalContext } from '@/components/feedback/toastContext';
import { Text } from '@/components/Text';
import { colors, radii, spacing } from '@/theme';

type BannerProps = {
  tone: 'error' | 'success' | 'info';
  message: string;
  /** What can be done about it (e.g. "Try again"), shown under the message. */
  action?: ReactNode;
  /**
   * For an outcome that must be heard. A status that appears already holding its text is often not
   * read out, so on the web it is spoken through the app's lasting live region instead. Errors are
   * alerts, which are read out as they appear.
   */
  announce?: boolean;
};

/**
 * Inline status message. Errors use role="alert" so they are announced immediately; success and
 * info (neutral progress, e.g. "Refreshing...") are polite status updates.
 */
export function Banner({ tone, message, action, announce = false }: BannerProps) {
  const isError = tone === 'error';
  const say = useContext(ToastInternalContext)?.announce;
  // Once, by one route: the shared region replaces this element's own live semantics.
  const shared = announce && !isError && Platform.OS === 'web' && say !== undefined;
  useEffect(() => {
    if (shared) say?.('polite', message);
  }, [shared, say, message]);

  const box = (
    <View
      accessible
      role={isError ? 'alert' : shared ? undefined : 'status'}
      accessibilityLiveRegion={isError ? 'assertive' : shared ? 'none' : 'polite'}
      style={[styles.base, styles[tone]]}
    >
      <Text variant="label" color={isError ? 'error' : tone === 'info' ? 'muted' : 'ok'}>
        {message}
      </Text>
    </View>
  );
  if (!action) return box;
  // The action sits beside the message, not inside it: a screen reader reads the message as one
  // piece, and a control inside it could not be reached on its own.
  return (
    <View style={styles.withAction}>
      {box}
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  withAction: { gap: spacing.md },
  base: {
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  error: { backgroundColor: colors.errorSoft, borderColor: colors.errorBorder },
  success: { backgroundColor: colors.successSoft, borderColor: colors.successBorder },
  info: { backgroundColor: colors.infoSoft, borderColor: colors.infoBorder },
});
