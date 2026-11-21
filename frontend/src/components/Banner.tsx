import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { radii, spacing } from '@/theme';

type BannerProps = {
  tone: 'error' | 'success';
  message: string;
};

/**
 * Inline status message. Errors use role="alert" so they are announced immediately; success is a
 * polite status update.
 */
export function Banner({ tone, message }: BannerProps) {
  const isError = tone === 'error';
  return (
    <View
      accessible
      role={isError ? 'alert' : 'status'}
      accessibilityLiveRegion={isError ? 'assertive' : 'polite'}
      style={[styles.base, isError ? styles.error : styles.success]}
    >
      <Text variant="label" color={isError ? 'error' : 'ok'}>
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
  error: { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
  success: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
});
