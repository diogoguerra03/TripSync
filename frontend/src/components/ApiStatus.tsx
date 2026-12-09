import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useApiHealth, type ApiHealthStatus } from '@/api/useApiHealth';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, radii, shadows, spacing } from '@/theme';

/** How long "Connection restored" stays once the API answers again. */
const RESTORED_MS = 4_000;

const dotColor: Record<ApiHealthStatus, string> = {
  checking: colors.muted,
  online: colors.ok,
  offline: colors.error,
};

/**
 * Whether the backend can be reached, said only when it matters. While it answers (and while the
 * first check runs) there is nothing to see: a connection indicator that is always on is noise.
 * When it does not answer, a calm notice says so and offers to check again; when it answers again
 * after that, "Connection restored" is shown for a few seconds.
 *
 * Everything sits in one polite live region that is always mounted, so a change is announced
 * without moving focus. With `diagnostic`, development builds also show the raw status (it takes
 * a row of its own; the top bar shows `ApiDiagnostic` on its own instead).
 */
export function ApiStatus({
  diagnostic = false,
  variant = 'banner',
}: {
  diagnostic?: boolean;
  /**
   * `banner`: in the flow of the page (under the top bar). `floating`: above a floating bar, over
   * the page, so it carries its own border, shadow and backing.
   */
  variant?: 'banner' | 'floating';
} = {}) {
  const { status, recheck } = useApiHealth();
  // The API was unreachable at some point and has not answered since: the notice stays up, as
  // "checking", while a new check runs, instead of flickering away and back. Derived while
  // rendering from the change of status (not in an effect), so there is no frame in between.
  const [lost, setLost] = useState(status === 'offline');
  const [restored, setRestored] = useState(false);
  const [seen, setSeen] = useState(status);
  if (seen !== status) {
    setSeen(status);
    if (status === 'offline') {
      setLost(true);
      setRestored(false);
    } else if (status === 'online' && lost) {
      setLost(false);
      setRestored(true);
    }
  }

  // Its own effect: the one above runs again as soon as `lost` is cleared, which must not cancel
  // the timer.
  useEffect(() => {
    if (!restored) return;
    const timer = setTimeout(() => setRestored(false), RESTORED_MS);
    return () => clearTimeout(timer);
  }, [restored]);

  const checking = status === 'checking';

  return (
    <View role="status" accessibilityLiveRegion="polite" style={styles.live}>
      {lost ? (
        <View
          style={[
            styles.notice,
            variant === 'floating' ? [styles.floating, shadows.md] : styles.banner,
          ]}
        >
          <Icon name="cloud-offline-outline" size={20} color={colors.warning} />
          <Text variant="label" style={styles.message}>
            {checking
              ? 'Checking the connection…'
              : 'TripSync cannot be reached. Changes may not be saved.'}
          </Text>
          {checking ? null : (
            <Button size="compact" variant="secondary" label="Try again" onPress={recheck} />
          )}
        </View>
      ) : restored ? (
        <Text
          variant="caption"
          color="muted"
          style={[
            styles.restored,
            variant === 'floating' ? [styles.floating, styles.restoredFloating, shadows.sm] : null,
          ]}
        >
          Connection restored
        </Text>
      ) : null}
      {__DEV__ && diagnostic ? <ApiDiagnostic /> : null}
    </View>
  );
}

/**
 * Development builds only: the raw status of the API, pressable to check again. Shown where the
 * shell has room for it (the top bar).
 */
export function ApiDiagnostic() {
  const { status, recheck } = useApiHealth();
  if (!__DEV__) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Checks the connection again"
      onPress={recheck}
      style={styles.readout}
    >
      <View style={[styles.dot, { backgroundColor: dotColor[status] }]} aria-hidden />
      <Text variant="caption" color="muted">
        API: {status}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  live: { alignSelf: 'stretch' },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.warningSoft,
  },
  message: { flex: 1, minWidth: 160 },
  restored: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  banner: { marginTop: spacing.sm },
  // Over the page: a border and a backing of its own, a little room below, never too wide.
  floating: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 440,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.warningBorder,
    borderRadius: radii.md,
    backgroundColor: colors.warningSoft,
  },
  restoredFloating: {
    width: 'auto',
    borderColor: colors.border,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
  },
  readout: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    cursor: 'pointer',
  },
  dot: { width: 8, height: 8, borderRadius: radii.pill },
});
