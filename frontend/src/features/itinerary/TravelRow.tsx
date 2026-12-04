import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ROUTE_MODES, type RouteMode } from '@/api/routes';
import { openExternal } from '@/components/ExternalLink';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { Text } from '@/components/Text';
import { colors, DISABLED_OPACITY, MIN_TOUCH, radii, spacing } from '@/theme';

import {
  directionsUrl,
  formatDistance,
  formatDuration,
  legProblem,
  MODE_LABEL,
  shortWarningText,
  warningText,
  type LegView,
} from './routeLogic';

export const MODE_ICON = { WALK: 'walk-outline', DRIVE: 'car-outline' } as const;

/** The menus of one row: how it is travelled, and where else to get directions. */
export type LegMenu = 'mode' | 'maps';

type TravelRowProps = {
  travel: LegView;
  dayMode: RouteMode;
  loading: boolean;
  /** The mode cannot be changed now. Directions elsewhere still can be opened. */
  disabled: boolean;
  /** Another activity (a cancelled one) stands between this row and where it leads. */
  naming: boolean;
  menu: LegMenu | null;
  onMenu: (which: LegMenu, open: boolean) => void;
  /** `null` returns the leg to the day's mode. */
  onMode: (mode: RouteMode | null) => void;
};

/** What there is to say about getting there: figures only for a current, calculated leg. */
function summary(
  travel: LegView,
  loading: boolean,
): { text: string; distance?: string; known: boolean } {
  const { leg, outdated } = travel;
  if (!leg) {
    const text = loading ? 'Calculating…' : outdated ? 'Out of date' : 'Not calculated';
    return { text, known: false };
  }
  const problem = legProblem(travel);
  if (problem) return { text: problem, known: false };
  if (leg.distanceMeters === 0 && !leg.geometry) return { text: 'Same place', known: true };
  return {
    text: formatDuration(leg.durationSeconds ?? 0),
    distance: formatDistance(leg.distanceMeters ?? 0),
    known: true,
  };
}

/**
 * The way from one activity to the next, between their cards: what it takes, whether the schedule
 * allows it, how it is travelled (changeable for this leg) and directions in Google Maps.
 */
export function TravelRow({
  travel,
  dayMode,
  loading,
  disabled,
  naming,
  menu,
  onMenu,
  onMode,
}: TravelRowProps) {
  const { from, to, mode, overridden, leg } = travel;
  const modeTrigger = useRef<ComponentRef<typeof View>>(null);
  const mapsTrigger = useRef<ComponentRef<typeof View>>(null);
  const [explained, setExplained] = useState(false);
  const between = `from ${from.title} to ${to.title}`;
  const { text, distance, known } = summary(travel, loading);
  const directions = directionsUrl(from, to, mode === 'WALK' ? 'walking' : 'driving');
  const transit = directionsUrl(from, to, 'transit');
  const warning = leg?.warning ?? null;

  const modes: MenuOption[] = ROUTE_MODES.map((value) => ({
    key: value,
    label: MODE_LABEL[value],
    accessibilityLabel: `${MODE_LABEL[value]} ${between}`,
    icon: MODE_ICON[value],
    checked: value === mode,
    onSelect: () => onMode(value),
  }));
  if (overridden) {
    modes.push({
      key: 'default',
      label: `Use the day's mode (${MODE_LABEL[dayMode]})`,
      icon: 'refresh',
      onSelect: () => onMode(null),
    });
  }
  const maps: MenuOption[] =
    directions && transit
      ? [
          { key: 'directions', url: directions, way: MODE_LABEL[mode], icon: MODE_ICON[mode] },
          { key: 'transit', url: transit, way: 'Public transport', icon: 'bus-outline' as const },
        ].map(({ key, url, way, icon }) => ({
          key,
          label: `${way} in Google Maps`,
          accessibilityLabel: `${way} in Google Maps ${between}`,
          icon,
          onSelect: () => openExternal(url),
        }))
      : [];

  return (
    <View
      role="listitem"
      accessibilityLabel={`Travel ${between}`}
      aria-label={`Travel ${between}`}
      style={[styles.row, mode === 'WALK' ? styles.walking : styles.driving]}
    >
      <View style={styles.line}>
        <Pressable
          ref={modeTrigger}
          accessibilityRole="button"
          accessibilityLabel={`Travel mode ${between}: ${MODE_LABEL[mode]}`}
          accessibilityState={{ disabled, expanded: menu === 'mode' }}
          aria-expanded={menu === 'mode'}
          aria-haspopup="menu"
          disabled={disabled || undefined}
          onPress={disabled ? undefined : () => onMenu('mode', menu !== 'mode')}
          style={[styles.mode, disabled && styles.disabled]}
        >
          <Icon name={MODE_ICON[mode]} size={18} color={colors.primary} />
          <Icon name="chevron-down" size={12} color={colors.primary} />
        </Pressable>
        <View style={styles.middle}>
          <Text
            variant={known ? 'label' : 'caption'}
            color={known ? 'text' : 'muted'}
            style={styles.figures}
          >
            {text}
            {distance ? (
              <Text variant="caption" color="muted">
                {` · ${distance}`}
              </Text>
            ) : null}
          </Text>
          {warning ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${shortWarningText(warning)}. ${warningText(warning)}`}
              accessibilityState={{ expanded: explained }}
              aria-expanded={explained}
              onPress={() => setExplained(!explained)}
              style={styles.warningTouch}
            >
              <View style={styles.warning}>
                <Icon name="warning-outline" size={14} color={colors.accentStrong} />
                <Text variant="caption" color="accentStrong">
                  {shortWarningText(warning)}
                </Text>
                <Icon
                  name={explained ? 'chevron-up' : 'chevron-down'}
                  size={12}
                  color={colors.accentStrong}
                />
              </View>
            </Pressable>
          ) : null}
        </View>
        {maps.length > 0 ? (
          <IconButton
            ref={mapsTrigger}
            icon="navigate-outline"
            iconSize={18}
            label={`Directions in Google Maps ${between}`}
            expanded={menu === 'maps'}
            onPress={() => onMenu('maps', menu !== 'maps')}
          />
        ) : null}
      </View>
      {warning && explained ? (
        <Text variant="caption" color="accentStrong" style={styles.detail}>
          {warningText(warning)}
        </Text>
      ) : null}
      {naming ? (
        <Text variant="caption" color="muted" style={styles.detail}>
          {`To ${to.title}`}
        </Text>
      ) : null}
      {menu === 'mode' ? (
        <MenuList
          label={`Travel mode ${between}`}
          trigger={modeTrigger}
          onClose={() => onMenu('mode', false)}
          options={modes}
        />
      ) : null}
      {menu === 'maps' && maps.length > 0 ? (
        <MenuList
          label={`Directions in Google Maps ${between}`}
          trigger={mapsTrigger}
          align="end"
          onClose={() => onMenu('maps', false)}
          options={maps}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // A connector between two cards: set in from them, with a rail that says how it is travelled
  // (dashed on foot, solid by car, as the lines on the map).
  row: { marginLeft: spacing.md, borderLeftWidth: 2, borderLeftColor: colors.primary },
  walking: { borderStyle: 'dashed' },
  driving: { borderStyle: 'solid' },
  line: { flexDirection: 'row', alignItems: 'flex-start' },
  mode: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    cursor: 'pointer',
  },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  // The warning goes beside the figures, or under them where there is no room.
  middle: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    columnGap: spacing.sm,
  },
  // Level with the icons beside it, which are centred in the touch height.
  figures: { flexShrink: 1, minWidth: 0, paddingTop: spacing.md },
  warningTouch: { minHeight: MIN_TOUCH, justifyContent: 'center', cursor: 'pointer' },
  warning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.accentSoft,
  },
  detail: { paddingLeft: spacing.md, paddingBottom: spacing.xs },
});
