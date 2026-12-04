import { useContext, useEffect, type ComponentProps, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { ToastInternalContext } from '@/components/feedback/toastContext';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, radii, spacing } from '@/theme';

type BannerProps = {
  tone: 'error' | 'success' | 'info' | 'warning';
  message: string;
  /** What can be done about it (e.g. "Try again"), shown under the message. */
  action?: ReactNode;
  /** The action is part of the banner, beside the message while there is room for both. */
  compact?: boolean;
  /** Decorative, before the message. */
  icon?: ComponentProps<typeof Icon>['name'];
  /**
   * For an outcome that must be heard. A status that appears already holding its text is often not
   * read out, so on the web it is spoken through the app's lasting live region instead. Errors are
   * alerts, which are read out as they appear.
   */
  announce?: boolean;
};

/**
 * Inline status message. Errors use role="alert" so they are announced immediately; success, info
 * (neutral progress, e.g. "Refreshing...") and warnings are polite status updates.
 */
export function Banner({
  tone,
  message,
  action,
  compact = false,
  icon,
  announce = false,
}: BannerProps) {
  const isError = tone === 'error';
  const say = useContext(ToastInternalContext)?.announce;
  // Once, by one route: the shared region replaces this element's own live semantics.
  const shared = announce && !isError && Platform.OS === 'web' && say !== undefined;
  useEffect(() => {
    if (shared) say?.('polite', message);
  }, [shared, say, message]);

  const color = (
    { error: 'error', success: 'ok', info: 'muted', warning: 'accentStrong' } as const
  )[tone];
  const text = (
    <Text variant="label" color={color} style={icon || compact ? styles.grow : undefined}>
      {message}
    </Text>
  );
  const inside = compact && action !== undefined;
  const box = (
    <View
      accessible
      role={isError ? 'alert' : shared ? undefined : 'status'}
      accessibilityLiveRegion={isError ? 'assertive' : shared ? 'none' : 'polite'}
      style={[
        inside ? styles.message : [styles.base, styles[tone]],
        icon !== undefined && styles.withIcon,
      ]}
    >
      {icon ? (
        <Icon
          name={icon}
          size={20}
          color={tone === 'warning' ? colors.accentStrong : colors.muted}
        />
      ) : null}
      {text}
    </View>
  );
  if (!action) return box;
  // The action sits beside the message, not inside it: a screen reader reads the message as one
  // piece, and a control inside it could not be reached on its own.
  return (
    <View style={inside ? [styles.base, styles[tone], styles.compact] : styles.withAction}>
      {box}
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  withAction: { gap: spacing.md },
  compact: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    columnGap: spacing.md,
    rowGap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  // Wraps onto its own line before it gets too narrow to read.
  message: { flexGrow: 1, flexShrink: 1, flexBasis: 200 },
  withIcon: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1, minWidth: 0 },
  base: {
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  error: { backgroundColor: colors.errorSoft, borderColor: colors.errorBorder },
  success: { backgroundColor: colors.successSoft, borderColor: colors.successBorder },
  info: { backgroundColor: colors.infoSoft, borderColor: colors.infoBorder },
  warning: { backgroundColor: colors.accentSoft, borderColor: colors.accentStrong },
});
