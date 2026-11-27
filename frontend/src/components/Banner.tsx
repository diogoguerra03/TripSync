import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { colors, radii, spacing } from '@/theme';

type BannerProps = {
  tone: 'error' | 'success' | 'info';
  message: string;
};

/**
 * Inline status message. Errors use role="alert" so they are announced immediately; success and
 * info (neutral progress, e.g. "Refreshing...") are polite status updates.
 */
export function Banner({ tone, message }: BannerProps) {
  const isError = tone === 'error';
  return (
    <View
      accessible
      role={isError ? 'alert' : 'status'}
      accessibilityLiveRegion={isError ? 'assertive' : 'polite'}
      style={[styles.base, styles[tone]]}
    >
      <Text variant="label" color={isError ? 'error' : tone === 'info' ? 'muted' : 'ok'}>
        {message}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  error: { backgroundColor: colors.errorSoft, borderColor: colors.errorBorder },
  success: { backgroundColor: colors.successSoft, borderColor: colors.successBorder },
  info: { backgroundColor: colors.infoSoft, borderColor: colors.infoBorder },
});
