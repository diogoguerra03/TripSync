import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  type PressableStateCallbackType,
  View,
} from 'react-native';

import { ACTIVITY_STATUSES, type ActivityDto, type ActivityStatus } from '@/api/activities';
import { Badge } from '@/components/Badge';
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
import { CATEGORY, distinctLocation, STATUS_LABEL } from './labels';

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
  /** The grip that drags the card to another place of its list (see `ReorderableList`). */
  dragHandle?: ReactNode;
  /** The day picker, when this card shows it: the days that can be chosen. */
  picker: { min: IsoParts; max: IsoParts } | null;
  onPickDate: (activity: ActivityDto, date: string) => void;
  onCancelPick: () => void;
  /** "Show on map", where there is a map and the activity can be drawn on it. */
  onShowOnMap?: (activity: ActivityDto) => void;
  /**
   * Beside the map: the card itself (what it says, not its controls) selects its marker, instead of
   * a button of its own. Only with `onShowOnMap`.
   */
  selectsOnMap?: boolean;
  /** The number of its marker on the map as it is now, if it is on it. */
  marker?: number | null;
  /** The activity selected on the map beside the list. */
  selected?: boolean;
  /** Web: bring the card into view, then say it was done. */
  reveal?: boolean;
  onRevealed?: () => void;
};

export type ActivityMenu = 'actions';

/** Web: the pointer is over it (react-native-web adds `hovered` to a Pressable's state). */
const hovering = (state: PressableStateCallbackType) =>
  (state as PressableStateCallbackType & { hovered?: boolean }).hovered === true;

/**
 * One activity on a compact row: a box to tick it off (one press from planned to completed), then
 * its time, title, and what and where, and an overflow menu: edit, schedule, manual order, status
 * (cancelled is there, two presses away) and delete. Planned says nothing; completed and cancelled
 * have a chip, and a cancelled one is struck through and has no box.
 *
 * Beside the map (`selectsOnMap`) the text of a located card is itself the button that selects its
 * marker; elsewhere a small map button does it. The two are never nested in another control.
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
  dragHandle = null,
  picker,
  onPickDate,
  onCancelPick,
  onShowOnMap,
  selectsOnMap = false,
  marker = null,
  selected,
  reveal = false,
  onRevealed,
}: ActivityCardProps) {
  const { title, startTime, endTime, status } = activity;
  const category = CATEGORY[activity.category];
  const location = distinctLocation(title, activity.locationName);
  const overnight = isOvernight(startTime, endTime);
  const cancelled = status === 'CANCELLED';
  const completed = status === 'COMPLETED';
  const settled = cancelled || completed;
  const off = disabled || pending;
  const doneBox = useRef<ComponentRef<typeof View>>(null);
  const actionsButton = useRef<ComponentRef<typeof View>>(null);
  // Also when the box appears during a save (a cancelled one set back to planned).
  useWebBusy(doneBox, pending && !cancelled, disabled);
  const card = useRef<ComponentRef<typeof View>>(null);
  const detailsId = useId();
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

  const timeLabel = startTime
    ? `From ${startTime}${endTime ? ` to ${endTime}` : ''}${overnight ? ', ends next day' : ''}`
    : null;
  const mapLabel = `Show ${title} on map${marker === null ? '' : `, marker ${marker}`}`;
  const selectable = Boolean(onShowOnMap) && selectsOnMap;

  // What the card says: time, title, then what and where. Beside the map it is the select button.
  const details = (
    <>
      {startTime ? (
        <View accessible accessibilityLabel={timeLabel ?? undefined} style={styles.time}>
          <Text variant="label" color={settled ? 'muted' : 'primary'}>
            {endTime ? `${startTime} – ${endTime}` : startTime}
          </Text>
          {overnight ? (
            <Text variant="caption" color="muted">
              next day
            </Text>
          ) : null}
        </View>
      ) : null}
      <Text
        variant="label"
        color={settled ? 'muted' : 'text'}
        style={cancelled ? styles.struck : undefined}
      >
        {title}
      </Text>
      <View style={styles.details}>
        <Icon name={category.icon} size={14} color={settled ? colors.muted : colors.primary} />
        <Text variant="caption" color="muted">
          {category.label}
        </Text>
        {location ? (
          <>
            <Text variant="caption" color="muted" aria-hidden>
              ·
            </Text>
            <Text variant="caption" color="muted" style={styles.location}>
              {location}
            </Text>
          </>
        ) : null}
      </View>
      {showDate && activity.date ? (
        <Text variant="caption" color="primary">
          {formatShortDate(activity.date) ?? activity.date}
        </Text>
      ) : null}
      {cancelled ? (
        // Completed says it with its ticked box alone; cancelled has no box, so it is written.
        <View style={styles.chips}>
          <Badge label={STATUS_LABEL[status]} tone="neutral" />
        </View>
      ) : null}
    </>
  );

  return (
    <View
      ref={card}
      role="listitem"
      accessibilityLabel={title}
      aria-label={title}
      style={[styles.card, cancelled && styles.settled, selected && styles.chosen]}
    >
      <View style={styles.row}>
        {dragHandle}
        {cancelled ? (
          // Nothing to tick off: it is restored from the menu.
          <View style={styles.box} aria-hidden importantForAccessibility="no-hide-descendants">
            <Icon name="close-circle-outline" size={22} color={colors.muted} />
          </View>
        ) : (
          <Pressable
            ref={doneBox}
            role="checkbox"
            accessibilityRole="checkbox"
            accessibilityLabel={`Mark ${title} as completed`}
            accessibilityState={{ checked: completed, disabled: off, busy: pending }}
            aria-checked={completed}
            aria-busy={pending}
            // Not disabled while saving, so the focus stays here (see IconButton).
            disabled={disabled || undefined}
            onPress={
              off ? undefined : () => onStatus(activity, completed ? 'PLANNED' : 'COMPLETED')
            }
            style={(state) => [
              styles.box,
              styles.pressable,
              off && styles.disabled,
              hovering(state) && !off && styles.boxHovered,
            ]}
          >
            <View style={[styles.tick, completed && styles.ticked]}>
              {completed ? <Icon name="checkmark" size={16} color={colors.onPrimary} /> : null}
            </View>
          </Pressable>
        )}
        {selectable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mapLabel}
            accessibilityHint={timeLabel ?? undefined}
            aria-describedby={detailsId}
            accessibilityState={{ selected }}
            // Pressing again does not undo it: said only where the choice is shown.
            aria-pressed={selected}
            onPress={() => onShowOnMap?.(activity)}
            style={(state) => [
              styles.text,
              styles.selectable,
              (hovering(state) || state.pressed) && !selected && styles.selectableHovered,
            ]}
          >
            <View nativeID={detailsId} id={detailsId} style={styles.textInner}>
              {details}
            </View>
            {marker !== null ? (
              // The number its marker carries on the map as it is now.
              <View
                style={[styles.markerNumber, completed && styles.markerDone, styles.markerCorner]}
                aria-hidden
              >
                <Text variant="caption" color={completed ? 'muted' : 'onPrimary'}>
                  {marker}
                </Text>
              </View>
            ) : null}
          </Pressable>
        ) : (
          <View style={styles.textInner}>{details}</View>
        )}
        {onShowOnMap && !selectable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={mapLabel}
            accessibilityState={{ selected }}
            aria-pressed={selected}
            onPress={() => onShowOnMap(activity)}
            style={(state) => [styles.box, styles.pressable, hovering(state) && styles.boxHovered]}
          >
            {marker === null ? (
              <Icon name="location-outline" size={20} color={colors.primary} />
            ) : (
              <View style={styles.mapIcon}>
                <Icon name="location-outline" size={20} color={colors.primary} />
                <View
                  style={[styles.markerNumber, completed && styles.markerDone, styles.markerBadge]}
                >
                  <Text
                    variant="caption"
                    color={completed ? 'muted' : 'onPrimary'}
                    style={styles.markerText}
                  >
                    {marker}
                  </Text>
                </View>
              </View>
            )}
          </Pressable>
        ) : null}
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
          onPress={() => onMenu(menu === 'actions' ? null : 'actions')}
        />
      </View>

      {menu === 'actions' ? (
        <MenuList
          label={`Actions for ${title}`}
          trigger={actionsButton}
          align="end"
          initialFocus="first"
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
            ...ACTIVITY_STATUSES.map((value, index) => ({
              key: value,
              label: STATUS_LABEL[value],
              accessibilityLabel: `${STATUS_LABEL[value]}: ${title}`,
              heading: index === 0 ? 'Status' : undefined,
              checked: value === status,
              onSelect: () => {
                if (value !== status) onStatus(activity, value);
              },
            })),
            {
              key: 'delete',
              label: 'Delete activity',
              accessibilityLabel: `Delete ${title}`,
              icon: 'trash-outline',
              danger: true,
              opensSurface: true,
              divider: true,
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
    paddingVertical: 2,
    paddingRight: 2,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
  },
  settled: { backgroundColor: colors.surfaceMuted },
  // Subtle: the card stays readable, its edge and a soft tint say it is the one on the map.
  chosen: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  row: { flexDirection: 'row', alignItems: 'flex-start' },
  // A full touch target for the box, the map button and the menu.
  box: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  pressable: { cursor: 'pointer' },
  boxHovered: { backgroundColor: colors.surfaceMuted },
  tick: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ticked: { borderColor: colors.ok, backgroundColor: colors.ok },
  // The select button beside the map: what the card says, and the marker's number at its end.
  text: { flex: 1, minWidth: 0, flexDirection: 'row', alignSelf: 'stretch' },
  textInner: { flex: 1, minWidth: 0, paddingVertical: spacing.xs + 2, gap: 2 },
  selectable: { cursor: 'pointer', borderRadius: radii.md, paddingHorizontal: spacing.xs },
  selectableHovered: { backgroundColor: colors.surfaceMuted },
  time: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing.sm },
  details: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.xs,
  },
  location: { flexShrink: 1 },
  chips: { flexDirection: 'row', paddingTop: 2 },
  struck: { textDecorationLine: 'line-through' },
  mapIcon: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  markerNumber: {
    minWidth: 20,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
  },
  markerCorner: { alignSelf: 'flex-start', marginTop: spacing.sm, marginLeft: spacing.xs },
  // As a completed activity's marker is drawn on the map (MapLibreCanvas): pale, with a grey edge.
  markerDone: {
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  markerBadge: { position: 'absolute', right: -8, top: -6, minWidth: 18 },
  markerText: { fontSize: 11, lineHeight: 16 },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  pending: { height: MIN_TOUCH, justifyContent: 'center' },
  picker: { gap: spacing.sm, padding: spacing.sm },
});
