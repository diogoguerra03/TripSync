import { useContext, useEffect, type ComponentProps, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ToastInternalContext } from '@/components/feedback/toastContext';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, radii, spacing } from '@/theme';

import { useLive } from './liveContext';

export const RECONNECTING_MESSAGE = 'Reconnecting live updates...';
export const PAUSED_MESSAGE =
  'Live updates are paused. Changes by others may take a while to appear.';
/** What the inline form shows; its name and its announcement are the whole message. */
export const RECONNECTING_SHORT = 'Reconnecting…';
export const PAUSED_SHORT = 'Live updates paused';

/**
 * Nothing while healthy. Each state is announced once, when it begins.
 *
 * `inline`: a compact status for the trip's header row on wide screens (beside the trip menu). It
 * takes no height of its own, so when it arrives late nothing below it moves: not the section tabs,
 * not the section. Phones keep the banner above the section (their navigation is at the bottom).
 */
export function LiveNotice({ inline = false }: { inline?: boolean }) {
  const { status, refresh } = useLive();
  if (status === 'reconnecting') {
    return inline ? (
      <InlineStatus
        key={status}
        icon="sync-outline"
        tone="muted"
        short={RECONNECTING_SHORT}
        message={RECONNECTING_MESSAGE}
      />
    ) : (
      <Banner
        key={status}
        tone="info"
        icon="sync-outline"
        message={RECONNECTING_MESSAGE}
        announce
      />
    );
  }
  if (status === 'paused') {
    const action = (
      <Button
        label="Refresh"
        variant={inline ? 'ghost' : 'secondary'}
        size={inline ? 'compact' : 'default'}
        onPress={refresh}
      />
    );
    return inline ? (
      <InlineStatus
        key={status}
        icon="cloud-offline-outline"
        tone="warning"
        short={PAUSED_SHORT}
        message={PAUSED_MESSAGE}
        action={action}
      />
    ) : (
      <Banner
        key={status}
        tone="warning"
        icon="cloud-offline-outline"
        message={PAUSED_MESSAGE}
        compact
        announce
        action={action}
      />
    );
  }
  return null;
}

function InlineStatus({
  icon,
  tone,
  short,
  message,
  action,
}: {
  icon: ComponentProps<typeof Icon>['name'];
  tone: 'muted' | 'warning';
  short: string;
  message: string;
  action?: ReactNode;
}) {
  // As the banner: on the web through the app's lasting live region, once.
  const say = useContext(ToastInternalContext)?.announce;
  const shared = Platform.OS === 'web' && say !== undefined;
  useEffect(() => {
    if (shared) say?.('polite', message);
  }, [shared, say, message]);
  return (
    <View style={styles.inline}>
      <View
        accessible
        role={shared ? 'group' : 'status'}
        accessibilityLiveRegion={shared ? 'none' : 'polite'}
        accessibilityLabel={message}
        style={[styles.pill, tone === 'warning' && styles.warning]}
      >
        <Icon name={icon} size={16} color={tone === 'warning' ? colors.warning : colors.muted} />
        <Text variant="caption" color={tone} style={styles.short} numberOfLines={1}>
          {short}
        </Text>
      </View>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceMuted,
    flexShrink: 1,
    minWidth: 0,
  },
  warning: { backgroundColor: colors.warningSoft },
  short: { fontWeight: '600', flexShrink: 1 },
});
