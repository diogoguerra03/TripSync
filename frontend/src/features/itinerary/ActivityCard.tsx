import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';

import { ACTIVITY_STATUSES, type ActivityDto, type ActivityStatus } from '@/api/activities';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { Text } from '@/components/Text';
import { useWebBusy } from '@/components/useWebBusy';
import type { IsoParts } from '@/features/trips/dates';
import { DatePickerPanel } from '@/features/trips/DateField';
import { formatShortDate } from '@/features/trips/format';
import { colors, DISABLED_OPACITY, MIN_TOUCH, radii, spacing } from '@/theme';

import { isOvernight } from './grouping';
import { CATEGORY, STATUS_LABEL } from './labels';

type ActivityCardProps = {
  activity: ActivityDto;
  /** Show the date too (activities outside the trip dates). */
  showDate?: boolean;
  /** A write of this activity is running: shown, and nothing else can be started on it. */
  pending: boolean;
  /** The trip itself is busy. */
  disabled: boolean;
  onStatus: (activity: ActivityDto, status: ActivityStatus) => void;
  onEdit: (activity: ActivityDto) => void;
  onDelete: (activity: ActivityDto) => void;
  /** Web: the card is being removed with the focus inside it. Read once, when the card appears. */
  onRemovedWithFocus: () => void;
  /** Which of this card's menus is open. The section holds it: one menu at a time. */
  menu: ActivityMenu | null;
  onMenu: (menu: ActivityMenu | null) => void;
  /** An order is being saved: no scheduling or reordering can be started meanwhile. */
  schedulingBlocked: boolean;
  /** Move to another day (or schedule): the section opens `picker`. */
  onSchedule: (activity: ActivityDto) => void;
  onUnschedule: (activity: ActivityDto) => void;
  /** Manual order; absent where there is nowhere to go, and for timed activities. */
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  /** The day picker, when this card shows it: the days that can be chosen. */
  picker: { min: IsoParts; max: IsoParts } | null;
  onPickDate: (activity: ActivityDto, date: string) => void;
  onCancelPick: () => void;
  /** "Show on map", where there is a map and the activity can be drawn on it. */
  onShowOnMap?: (activity: ActivityDto) => void;
  /** The number of its marker on the map as it is now, if it is on it. */
  marker?: number | null;
  /** The activity selected on the map beside the list. */
  selected?: boolean;
  /** Web: bring the card into view, then say it was done. */
  reveal?: boolean;
  onRevealed?: () => void;
};

export type ActivityMenu = 'status' | 'actions';

/**
 * Below this card width a timed activity puts its time above the title. Side by side, the time,
 * icon and menu take about 180: under 340 the title would be left with less than 160. That is the
 * case on phones narrower than about 400.
 */
export const STACKED_CARD_BELOW = 340;

/** Whether the card is too narrow for the time beside the title. Unmeasured (0) is not. */
export const isNarrowCard = (width: number) => width > 0 && width < STACKED_CARD_BELOW;

/**
 * One activity on a compact row: its time first, then what and where, its status (a selector) and
 * an overflow menu: edit, schedule, manual order and delete.
 */
export function ActivityCard({
  activity,
  showDate = false,
  pending,
  disabled,
  onStatus,
  onEdit,
  onDelete,
  onRemovedWithFocus,
  menu,
  onMenu,
  schedulingBlocked,
  onSchedule,
  onUnschedule,
  onMoveUp,
  onMoveDown,
  picker,
  onPickDate,
  onCancelPick,
  onShowOnMap,
  marker = null,
  selected,
  reveal = false,
  onRevealed,
}: ActivityCardProps) {
  const { title, startTime, endTime, locationName, status } = activity;
  const category = CATEGORY[activity.category];
  const overnight = isOvernight(startTime, endTime);
  const cancelled = status === 'CANCELLED';
  const settled = cancelled || status === 'COMPLETED';
  const off = disabled || pending;
  const statusButton = useRef<ComponentRef<typeof View>>(null);
  const actionsButton = useRef<ComponentRef<typeof View>>(null);
  const statusPill = useRef<ComponentRef<typeof View>>(null);
  useWebBusy(statusButton, pending, disabled);
  const card = useRef<ComponentRef<typeof View>>(null);
  // The card's own width, not the window's: a sidebar or a future split view narrows it too.
  const [width, setWidth] = useState(0);
  const stacked = Boolean(startTime) && isNarrowCard(width);
  const removed = useRef(onRemovedWithFocus);
  // An open menu holds the focus, though it is not inside the card in the page.
  const menuOpen = useRef(false);
  useLayoutEffect(() => {
    menuOpen.current = menu !== null;
  }, [menu]);
  // Web: a card that goes (deleted, moved) while it holds the focus hands it on first. This runs
  // before its elements leave the page, however the removal came about.
  useLayoutEffect(() => {
    const node = card.current as unknown as { contains?: (other: unknown) => boolean } | null;
    const handOn = removed.current;
    return () => {
      if (Platform.OS !== 'web' || typeof document === 'undefined') return;
      if (menuOpen.current || node?.contains?.(document.activeElement)) handOn();
    };
  }, []);
  const toggle = (which: ActivityMenu) => onMenu(menu === which ? null : which);

  // Chosen on the map: scrolled to only as far as needed, and the focus stays where it is.
  const revealed = useRef(onRevealed);
  useEffect(() => {
    revealed.current = onRevealed;
  });
  useEffect(() => {
    if (!reveal) return;
    if (Platform.OS === 'web') {
      (card.current as unknown as Element | null)?.scrollIntoView?.({ block: 'nearest' });
    }
    revealed.current?.();
  }, [reveal]);

  /** Web: the day picker is about to close: its focus goes back to the button that led to it. */
  function backToActions() {
    if (Platform.OS !== 'web') return;
    const button = actionsButton.current as unknown as {
      focus?: (options: { preventScroll: boolean }) => void;
    } | null;
    button?.focus?.({ preventScroll: true });
  }

  // Android Back closes the day picker before it leaves the page.
  const picking = picker !== null;
  const cancelPick = useRef(onCancelPick);
  useEffect(() => {
    cancelPick.current = onCancelPick;
  });
  useEffect(() => {
    if (!picking || Platform.OS === 'web') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      cancelPick.current();
      return true;
    });
    return () => subscription.remove();
  }, [picking]);

  // Scheduling and manual order, between Edit and Delete.
  const scheduling: MenuOption[] = [];
  if (activity.date === null) {
    scheduling.push({
      key: 'schedule',
      label: 'Schedule',
      accessibilityLabel: `Schedule ${title}`,
      icon: 'calendar-outline',
      onSelect: () => onSchedule(activity),
    });
  } else {
    scheduling.push(
      {
        key: 'move-day',
        label: 'Move to day',
        accessibilityLabel: `Move ${title} to another day`,
        icon: 'calendar-outline',
        onSelect: () => onSchedule(activity),
      },
      {
        key: 'unschedule',
        label: 'Unschedule',
        accessibilityLabel: `Unschedule ${title}`,
        icon: 'file-tray-outline',
        // A timed one asks first.
        opensSurface: Boolean(startTime),
        onSelect: () => onUnschedule(activity),
      },
    );
  }
  if (onMoveUp) {
    scheduling.push({
      key: 'up',
      label: 'Move up',
      accessibilityLabel: `Move ${title} up`,
      icon: 'arrow-up',
      onSelect: onMoveUp,
    });
  }
  if (onMoveDown) {
    scheduling.push({
      key: 'down',
      label: 'Move down',
      accessibilityLabel: `Move ${title} down`,
      icon: 'arrow-down',
      onSelect: onMoveDown,
    });
  }

  return (
    <View
      ref={card}
      role="listitem"
      accessibilityLabel={title}
      aria-label={title}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.card, settled && styles.settled, selected && styles.chosen]}
    >
      <View style={[styles.row, stacked && styles.rowStacked]}>
        {startTime ? (
          <View
            accessible
            accessibilityLabel={`From ${startTime}${endTime ? ` to ${endTime}` : ''}${overnight ? ', ends next day' : ''}`}
            style={stacked ? styles.timeStacked : styles.time}
          >
            <Text variant="heading" color={settled ? 'muted' : 'primary'}>
              {startTime}
            </Text>
            {endTime ? (
              <Text variant="caption" color="muted">
                {`– ${endTime}`}
              </Text>
            ) : null}
            {overnight ? (
              <Text variant="caption" color="accentStrong">
                next day
              </Text>
            ) : null}
          </View>
        ) : null}
        <View style={styles.icon}>
          <Icon name={category.icon} size={18} color={colors.primary} />
        </View>
        <View style={styles.text}>
          <Text
            variant="label"
            color={settled ? 'muted' : 'text'}
            style={cancelled ? styles.struck : undefined}
          >
            {title}
          </Text>
          <View style={styles.details}>
            <Text variant="caption" color="muted">
              {category.label}
            </Text>
            {locationName ? (
              <>
                <Text variant="caption" color="muted" aria-hidden>
                  ·
                </Text>
                <Text variant="caption" color="muted" style={styles.location}>
                  {locationName}
                </Text>
              </>
            ) : null}
          </View>
          {showDate && activity.date ? (
            <Text variant="caption" color="accentStrong">
              {formatShortDate(activity.date) ?? activity.date}
            </Text>
          ) : null}
          <View style={styles.controls}>
            <Pressable
              ref={statusButton}
              accessibilityRole="button"
              accessibilityLabel={`Status of ${title}: ${STATUS_LABEL[status]}`}
              accessibilityState={{ disabled: off, busy: pending, expanded: menu === 'status' }}
              aria-busy={pending}
              aria-expanded={menu === 'status'}
              aria-haspopup="menu"
              // Not disabled while saving, so the focus stays here (see IconButton).
              disabled={disabled || undefined}
              onPress={off ? undefined : () => toggle('status')}
              style={[styles.statusTarget, off && styles.disabled]}
            >
              <View
                ref={statusPill}
                // Kept as a real view on Android, so the menu can be measured against it.
                collapsable={false}
                style={[styles.status, status === 'PLANNED' && styles.planned]}
              >
                <Text variant="caption" color={status === 'PLANNED' ? 'accentStrong' : 'muted'}>
                  {STATUS_LABEL[status]}
                </Text>
                <Icon
                  name="chevron-down"
                  size={14}
                  color={status === 'PLANNED' ? colors.accentStrong : colors.muted}
                />
              </View>
            </Pressable>
            {onShowOnMap ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Show ${title} on map${marker === null ? '' : `, marker ${marker}`}`}
                accessibilityState={{ selected }}
                // Pressing again does not undo it: said only where the choice is shown.
                aria-pressed={selected}
                onPress={() => onShowOnMap(activity)}
                style={styles.statusTarget}
              >
                <View style={styles.mapAction}>
                  {marker === null ? (
                    <Icon name="location-outline" size={16} color={colors.primary} />
                  ) : (
                    // The number its marker carries on the map as it is now.
                    <View style={styles.markerNumber}>
                      <Text variant="caption" color="onPrimary">
                        {marker}
                      </Text>
                    </View>
                  )}
                  <Text variant="caption" color="primary">
                    Show on map
                  </Text>
                </View>
              </Pressable>
            ) : null}
          </View>
        </View>
        {pending ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={`Saving ${title}`}
            style={styles.pending}
          >
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : null}
        <IconButton
          ref={actionsButton}
          icon="ellipsis-horizontal"
          label={`Actions for ${title}`}
          expanded={menu === 'actions'}
          disabled={disabled}
          busy={pending}
          onPress={() => toggle('actions')}
        />
      </View>

      {menu === 'status' ? (
        <MenuList
          label={`Status of ${title}`}
          trigger={statusButton}
          anchor={statusPill}
          align="start"
          onClose={() => onMenu(null)}
          options={ACTIVITY_STATUSES.map((value) => ({
            key: value,
            label: STATUS_LABEL[value],
            accessibilityLabel: `${STATUS_LABEL[value]}: ${title}`,
            checked: value === status,
            onSelect: () => {
              if (value !== status) onStatus(activity, value);
            },
          }))}
        />
      ) : null}
      {menu === 'actions' ? (
        <MenuList
          label={`Actions for ${title}`}
          trigger={actionsButton}
          align="end"
          onClose={() => onMenu(null)}
          options={[
            {
              key: 'edit',
              label: 'Edit activity',
              accessibilityLabel: `Edit ${title}`,
              icon: 'create-outline',
              opensSurface: true,
              onSelect: () => onEdit(activity),
            },
            ...(schedulingBlocked ? [] : scheduling),
            {
              key: 'delete',
              label: 'Delete activity',
              accessibilityLabel: `Delete ${title}`,
              icon: 'trash-outline',
              danger: true,
              opensSurface: true,
              onSelect: () => onDelete(activity),
            },
          ]}
        />
      ) : null}
      {picker ? (
        <View style={styles.picker}>
          <Text variant="label">{activity.date ? 'Move to day' : 'Schedule on'}</Text>
          <DatePickerPanel
            label={`the new day of ${title}`}
            value={activity.date ?? ''}
            min={picker.min}
            max={picker.max}
            openAt={picker.min}
            onSelect={(date) => {
              backToActions();
              onPickDate(activity, date);
            }}
            onClose={() => {
              backToActions();
              onCancelPick();
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
  },
  settled: { backgroundColor: colors.surfaceMuted },
  chosen: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm },
  mapAction: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  markerNumber: {
    minWidth: 20,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  rowStacked: { flexWrap: 'wrap', rowGap: spacing.xs },
  time: { width: 60, paddingTop: 2 },
  // A full line of its own, so the icon, title and menu start on the next one.
  timeStacked: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.sm,
  },
  icon: {
    width: 32,
    height: 32,
    marginTop: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, minWidth: 0, paddingTop: 2 },
  details: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.xs },
  location: { flexShrink: 1 },
  struck: { textDecorationLine: 'line-through' },
  // The pill is small; the pressable around it keeps the full touch height.
  statusTarget: {
    alignSelf: 'flex-start',
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    cursor: 'pointer',
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  planned: { backgroundColor: colors.accentSoft, borderColor: colors.accentSoft },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  pending: { height: MIN_TOUCH, justifyContent: 'center' },
  picker: { gap: spacing.sm },
});
