import { useRef, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { Text } from '@/components/Text';
import { PlaceAttribution } from '@/features/places/PlaceAttribution';
import { spacing } from '@/theme';

import { formatWait } from './routeLogic';
import { MODE_ICON } from './TravelRow';
import type { DayRoutes } from './useDayRoutes';

const ALL_DONE = 'Routes calculated.';
const WORKING = 'Calculating routes…';

/** What the status line says; nothing while routes are hidden. */
export function routeStatus({ state, view, loading, expired }: DayRoutes): string {
  if (!state.shown) return '';
  if (loading) return WORKING;
  if (view.stale) return 'Itinerary changed. Update to refresh.';
  if (view.modeChanged) return 'Mode changed. Update to calculate it.';
  if (!state.result) return 'Routes not calculated.';
  if (expired) return 'Routes over 24 hours old. Update to refresh.';
  const done = view.legs.filter((l) => l.leg?.status === 'OK').length;
  return done === view.legs.length ? ALL_DONE : `${done} of ${view.legs.length} routes calculated.`;
}

/**
 * The controls of one day's routes. Nothing is calculated until the user presses Show routes or
 * Update routes.
 */
export function RouteBar({ routes, disabled }: { routes: DayRoutes; disabled: boolean }) {
  const { state, loading, wait, needsUpdate, problem } = routes;
  const main = useRef<ComponentRef<typeof View>>(null);
  const overridden = routes.view.legs.some((l) => l.overridden);
  const status = routeStatus(routes);
  // A calculation running behind hidden routes is not shown, and does not lock the button.
  const busy = loading && state.shown;
  // What the button and the rows already show is only for those who cannot see them.
  // So is the status under a failure, which says what matters.
  const quiet = status === ALL_DONE || status === WORKING || (state.shown && problem !== null);
  const toMain = () => (main.current as unknown as { focus?: () => void } | null)?.focus?.();

  return (
    <View role="group" aria-label="Routes for this day" style={styles.bar}>
      <View style={styles.controls}>
        {/* One row: the switch is named for assistive technology; its two icons and words say it. */}
        <View style={styles.mode}>
          <ChipGroup
            label="Default travel mode"
            kind="segmented"
            dense
            value={state.mode}
            onChange={routes.setMode}
            disabled={disabled}
            options={[
              { value: 'WALK', label: 'Walking', icon: MODE_ICON.WALK },
              { value: 'DRIVE', label: 'Driving', icon: MODE_ICON.DRIVE },
            ]}
          />
        </View>
        <View style={styles.actions}>
          {/* One button for both, so that the keyboard stays on it. */}
          <Button
            ref={main}
            label={busy ? 'Calculating…' : state.shown ? 'Update routes' : 'Show routes'}
            variant="ghost"
            size="compact"
            loading={busy}
            disabled={disabled}
            inactive={state.shown && (!needsUpdate || wait > 0)}
            onPress={state.shown ? routes.update : routes.show}
          />
          {state.shown ? (
            <Button
              label="Hide"
              accessibilityLabel="Hide routes"
              variant="ghost"
              size="compact"
              onPress={() => {
                // This button goes with the routes: the focus moves to the one that stays.
                toMain();
                routes.hide();
              }}
            />
          ) : null}
        </View>
      </View>
      <View style={styles.statusLine}>
        <View role="status" style={quiet ? styles.unseen : styles.status}>
          {status ? (
            <Text variant="caption" color="muted">
              {status}
            </Text>
          ) : null}
        </View>
        {state.shown && overridden ? (
          <Button
            label="Reset leg modes"
            variant="ghost"
            size="compact"
            disabled={disabled}
            onPress={() => {
              toMain();
              routes.resetLegModes();
            }}
          />
        ) : null}
      </View>
      {state.shown && problem && !loading ? <Banner tone="error" message={problem} /> : null}
      {state.shown && wait > 0 && !loading ? (
        <Text variant="caption" color="warning">
          {`Try again in ${formatWait(wait)}.`}
        </Text>
      ) : null}
    </View>
  );
}

/** Credits of the route data on screen: required wherever a route, its time or distance is shown. */
export function RouteCredits({ routes }: { routes: DayRoutes }) {
  const { state, view } = routes;
  if (!state.shown || !state.result || !view.legs.some((l) => l.leg !== null)) return null;
  return (
    <View style={styles.credits}>
      <Text variant="caption" color="muted">
        Estimates, without live traffic.
      </Text>
      <PlaceAttribution touch label="Routes:" credits={state.result.response.attribution} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Lighter than the day's two actions above it: pills and text, no filled or outlined buttons. The
  // 44 px targets of its rows touch rather than being spaced apart, and take back the gap above (the shapes keep 12 px between them).
  bar: { gap: 0, marginTop: -spacing.sm },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.xs,
    rowGap: 0,
  },
  mode: { alignItems: 'flex-start' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  statusLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.sm,
  },
  status: { flexShrink: 1, minWidth: 0 },
  unseen: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 },
  credits: { gap: spacing.xs },
});
