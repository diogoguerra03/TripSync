import { router, useLocalSearchParams, useNavigation, usePathname } from 'expo-router';
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import { Platform, StyleSheet, View, type ViewStyle } from 'react-native';

import type { ActivityDto, ActivityStatus } from '@/api/activities';
import { ApiError } from '@/api/client';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { IconButton } from '@/components/IconButton';
import { LoadError } from '@/components/LoadError';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { isDrawable, type MapEntry } from '@/features/maps/markers';
import { mapSupported } from '@/features/maps/TripMap';
import { PlaceAttribution, savedCredits } from '@/features/places/PlaceAttribution';
import { InsightsPanel } from '@/features/planning/InsightsPanel';
import { pairOf } from '@/features/planning/insightText';
import { useInsights } from '@/features/planning/useInsights';
import { formatIsoParts, parseIsoParts, todayParts } from '@/features/trips/dates';
import { formatShortDate } from '@/features/trips/format';
import { colors, spacing, useLayout, WORKSPACE_MAX_WIDTH } from '@/theme';

import { ActivityCard, type ActivityMenu } from './ActivityCard';
import { DayPicker, dayTabId } from './DayPicker';
import {
  activeOf,
  cancelledOf,
  countOf,
  dayOf,
  groupActivities,
  manualGroup,
  tripDays,
} from './grouping';
import {
  editActivityHref,
  isTripPath,
  newActivityHref,
  optimizeDayHref,
  parseView,
  suggestActivitiesHref,
  type ItineraryView,
} from './hrefs';
import { ItineraryMap } from './ItineraryMap';
import { dayCountLabel } from './labels';
import {
  ALREADY_DELETED_MESSAGE,
  CHANGED_WHILE_CHOOSING_MESSAGE,
  DELETE_UNCERTAIN_MESSAGE,
  describeActivityError,
  MOVE_CONFLICT_MESSAGE,
  MOVE_UNCERTAIN_MESSAGE,
  ORDER_CONFLICT_MESSAGE,
  ORDER_UNCERTAIN_MESSAGE,
  STATUS_CONFLICT_MESSAGE,
  STATUS_NOT_RELOADED_MESSAGE,
  STATUS_UNCERTAIN_MESSAGE,
} from './messages';
import { RouteBar, RouteCredits } from './RouteBar';
import { routeStops } from './routeLogic';
import { TravelRow, type LegMenu } from './TravelRow';
import { useActivities } from './useActivities';
import { useActivityWrites } from './useActivityWrites';
import { useDayRoutes } from './useDayRoutes';
import { useMapWorkspace } from './useMapWorkspace';
import { isMovable, overlayOrder, sameOrder, stepAmong, withMoved } from './dragOrder';
import { ReorderableList } from './ReorderableList';
import { mapActivityFieldErrors } from './validation';

/**
 * The width of the section itself (not of the window: a sidebar takes from it) from which the list
 * and the map are shown side by side.
 */
export const SPLIT_MIN_WIDTH = 900;

const clamp = (value: number, min: number, max: number) =>
  Math.round(Math.max(min, Math.min(value, max)));

/**
 * Web: the map stays on screen while the list beside it scrolls. Should its panel be taller than
 * the window (a short window, an open list of places), the panel scrolls by itself, so that its
 * end stays within reach.
 */
const sticky = (windowHeight: number) =>
  ({
    position: 'sticky',
    top: spacing.lg,
    maxHeight: windowHeight - 2 * spacing.lg,
    overflowY: 'auto',
  }) as unknown as ViewStyle;

/**
 * Beside the list, the room of the window that is not the map's: the page above it (header and
 * section tabs), and the controls of its panel above and below it.
 */
const SPLIT_MAP_CHROME = 320;
/**
 * On its own (phones, narrow windows): the page above the map (the trip's title, the toolbar and
 * the days) and the scope switch and notes of its panel.
 */
const NARROW_MAP_CHROME = 300;
/** The widest a classic scrollbar usually is: kept out of the width guessed before measuring. */
const SCROLLBAR_ALLOWANCE = 17;
/** The section width from which the view switch, the insights and the count share one row. */
const ONE_ROW_TOOLBAR = 600;

/** Web: the toolbar stays at the top of the page while the map alone scrolls under it. */
const stickyBar = {
  position: 'sticky',
  top: 0,
  zIndex: 2,
  backgroundColor: colors.background,
  paddingVertical: spacing.xs,
} as unknown as ViewStyle;

type ItinerarySectionProps = {
  tripId: string;
  startDate: string;
  endDate: string;
  /** The section is the one being looked at: only then is the server asked. */
  active: boolean;
  /** The trip itself is busy (being deleted or left). */
  disabled: boolean;
  /**
   * Whether the map alone is on screen (a phone or a narrow window, in the map view, once the
   * itinerary has loaded): the page then hides what would float over it. Never while loading or
   * after an error, when the List switch is not there to lead back.
   */
  onMapOnly?: (mapOnly: boolean) => void;
};

type Notice = { user: string | null; tone: 'error' | 'info'; message: string };

function safely(action: () => unknown) {
  try {
    action();
  } catch {
    // A toast is a courtesy.
  }
}

/** The itinerary of a trip: one day at a time, then what is unscheduled or outside the dates. */
export function ItinerarySection({
  tripId,
  startDate,
  endDate,
  active,
  disabled,
  onMapOnly,
}: ItinerarySectionProps) {
  const userId = useAuth().user?.id ?? null;
  const toast = useToast();
  const { confirm } = useAlert();
  const address = useLocalSearchParams<{ section?: string; day?: string; view?: string }>();
  // On another section of the trip the address says nothing about the itinerary, which stays
  // mounted and hidden: it keeps the day and view it was left with, or its map would move on.
  const inSection = address.section === 'itinerary';
  const [left, setLeft] = useState({ day: address.day, view: address.view });
  if (inSection && (left.day !== address.day || left.view !== address.view)) {
    setLeft({ day: address.day, view: address.view });
  }
  const params = inSection ? address : left;
  const result = useActivities(tripId, { enabled: active });
  const writes = useActivityWrites(tripId);
  const insights = useInsights(tripId, { enabled: active, activities: result.activities });
  const [notice, setNotice] = useState<Notice | null>(null);
  const dayPanel = useId();
  // This trip, its dialogs included: not another screen or tab of the app.
  const onTrip = isTripPath(usePathname(), tripId);
  const confirming = useRef(false);
  const reloadButton = useRef<ComponentRef<typeof View>>(null);
  const [menu, setMenu] = useState<{ id: string; which: ActivityMenu } | null>(null);
  // A menu closes when the section is no longer the one looked at (another section, a dialog on
  // top: it floats above the page and would stay), when the trip gets busy, and when its activity
  // starts saving or is gone.
  if (
    menu &&
    (!active ||
      disabled ||
      writes.busy.has(menu.id) ||
      !result.activities?.some((a) => a.id === menu.id))
  ) {
    setMenu(null);
  }

  const days = tripDays(startDate, endDate);
  // The day in the address when it is one of the trip's, else today during the trip, else day one.
  const [today] = useState(() => formatIsoParts(todayParts(new Date())));
  const asked = Array.isArray(params.day) ? params.day[0] : params.day;
  const selected =
    asked && days.includes(asked) ? asked : days.includes(today) ? today : (days[0] ?? null);

  const { windowHeight, windowWidth, isReady, isWide, padding } = useLayout();
  const navigation = useNavigation<{ replaceParams: (params: Record<string, string>) => void }>();
  const owner = `${userId}:${tripId}`;
  /**
   * The section's own width: decides between side by side and one at a time. Until it is measured,
   * what the window leaves of the page column, so that the first drawing is already in the right
   * layout and nothing moves when the measure comes (the measure is still what counts).
   */
  const [measured, setWidth] = useState(0);
  const width = measured > 0 ? measured : isReady ? estimateWidth(windowWidth, padding, isWide) : 0;
  const split = mapSupported && width >= SPLIT_MIN_WIDTH;
  const narrow = mapSupported && width > 0 && !split;
  const view = parseView(params.view);
  const mapOnly = narrow && view === 'map';
  const showsMapOnly =
    mapOnly && Boolean(result.activities) && !result.failed && !result.unavailable;
  const reportMapOnly = useRef(onMapOnly);
  useEffect(() => {
    reportMapOnly.current = onMapOnly;
  });
  useEffect(() => {
    reportMapOnly.current?.(showsMapOnly);
  }, [showsMapOnly]);
  useEffect(() => () => reportMapOnly.current?.(false), []);
  const mapShown = split || mapOnly;
  // Made when first shown, then kept (hidden): its camera survives a look at the list.
  const [mapMade, setMapMade] = useState<string | null>(null);
  if (mapShown && mapMade !== owner) setMapMade(owner);
  /**
   * An order just dropped, shown (and numbered on the map) while it is being saved; gone when the
   * save has ended, whichever way: the list then shows what the server has.
   */
  const [dropped, setDropped] = useState<{
    user: string | null;
    trip: string;
    ids: string[];
  } | null>(null);
  const shown = useMemo(
    () =>
      result.activities && dropped && dropped.user === userId && dropped.trip === tripId
        ? overlayOrder(result.activities, dropped.ids)
        : result.activities,
    [result.activities, dropped, userId, tripId],
  );
  const map = useMapWorkspace(owner, shown, { startDate, endDate }, selected);
  /** A card to scroll to: chosen on the map. */
  const [reveal, setReveal] = useState<string | null>(null);
  const [focusMap, setFocusMap] = useState(0);
  // Both are of this visit to this layout: nothing is scrolled or focused later by itself.
  if (reveal !== null && !split) setReveal(null);
  /** Presses of the "Map" switch. */
  const [mapChosen, setMapChosen] = useState(0);
  const viewSwitch = useRef<ComponentRef<typeof View>>(null);
  // Web: the switch goes to the top of the screen, so that the map is on it and the way back too.
  useEffect(() => {
    if (mapChosen === 0 || Platform.OS !== 'web') return;
    (viewSwitch.current as unknown as Element | null)?.scrollIntoView?.({ block: 'start' });
  }, [mapChosen]);

  /**
   * Web: where the page was scrolled when the map took the place of the list, so that coming back
   * to the list (its switch, Back) finds it where it was left. The map view is shorter: without
   * this the browser would clamp the page to its top.
   */
  const listScroll = useRef<{ node: Element; top: number } | null>(null);
  useLayoutEffect(() => {
    const saved = listScroll.current;
    if (mapOnly || !saved) return;
    listScroll.current = null;
    saved.node.scrollTop = saved.top;
    // Again once the page has its full height back (the room of the bar that returns with the list).
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        saved.node.scrollTop = saved.top;
      });
    }
  }, [mapOnly]);

  /** Changes the address in place, like choosing a day: Back still leaves the trip. */
  function showView(next: ItineraryView) {
    if (next === 'map' && !mapOnly && Platform.OS === 'web') {
      const node = scrollParent(viewSwitch.current as unknown as Element | null);
      if (node) listScroll.current = { node, top: node.scrollTop };
    }
    navigation.replaceParams({
      id: tripId,
      section: 'itinerary',
      ...(params.day ? { day: String(params.day) } : null),
      ...(next === 'map' ? { view: 'map' } : null),
    });
  }

  function showOnMap(activity: ActivityDto) {
    map.show(activity.id);
    if (narrow) {
      showView('map');
      setFocusMap((n) => n + 1);
    }
  }

  /** Chosen on the map. Beside the list, its card is brought into view. */
  function picked(entry: MapEntry) {
    if (!split) return;
    // Another day of the trip is turned to; unscheduled and outside ones are listed already.
    if (entry.when === 'day' && entry.date && entry.date !== selected) {
      router.setParams({ day: entry.date });
    }
    setReveal(entry.activityId);
  }

  // A glyph beside each label only where each button is wide enough to keep its words on one line.
  const [actionsWidth, setActionsWidth] = useState(0);
  const actionIcons = actionsWidth >= 384;
  /** The order being saved, to mark the card that was moved. */
  const [moved, setMoved] = useState<{ user: string | null; id: string } | null>(null);
  const ordering = writes.busy.has('order');
  /** Who has an order on its way from here: set at the press, before `ordering` is. */
  const sendingOrder = useRef<string | null>(null);
  /**
   * The card showing its day picker, as it was (version) when the picker was asked for, and the day
   * being looked at then.
   */
  const [picking, setPicking] = useState<{
    id: string;
    version: number;
    day: string | null;
  } | null>(null);
  if (picking) {
    const now = result.activities?.find((a) => a.id === picking.id);
    if (
      !active ||
      disabled ||
      ordering ||
      writes.busy.has(picking.id) ||
      !now ||
      picking.day !== selected
    ) {
      setPicking(null);
    } else if (now.version !== picking.version) {
      // The user chose to move what they saw: not what it has become.
      setPicking(null);
      setNotice({ user: userId, tone: 'info', message: CHANGED_WHILE_CHOOSING_MESSAGE });
    }
  }

  const show = (tone: Notice['tone'], message: string) =>
    setNotice({ user: userId, tone, message });
  /** A problem is also a toast: the card acted on may be far below the banner. */
  const problem = (title: string, message: string) => {
    show('error', message);
    safely(() => toast.error(title, { description: message }));
  };

  /** A card is going with the focus in it: to something that stays, without moving the page. */
  function keepFocus() {
    const button = reloadButton.current as unknown as {
      focus?: (options: { preventScroll: boolean }) => void;
    } | null;
    button?.focus?.({ preventScroll: true });
  }

  async function changeStatus(activity: ActivityDto, status: ActivityStatus) {
    setNotice(null);
    const outcome = await writes.update(activity.id, activity.version, { status });
    switch (outcome.kind) {
      case 'conflict':
        problem(
          'Status not changed',
          outcome.refreshed ? STATUS_CONFLICT_MESSAGE : STATUS_NOT_RELOADED_MESSAGE,
        );
        return;
      case 'uncertain':
        if (outcome.latest?.status === status) {
          safely(() => toast.info('The activity now shows that status'));
          return;
        }
        if (outcome.latest === null) {
          problem('Status not changed', ALREADY_DELETED_MESSAGE);
          return;
        }
        problem(
          'Status not confirmed',
          outcome.refreshed ? STATUS_UNCERTAIN_MESSAGE : STATUS_NOT_RELOADED_MESSAGE,
        );
        return;
      case 'missing':
        problem('Status not changed', ALREADY_DELETED_MESSAGE);
        return;
      case 'failed':
        problem('Status not changed', describeActivityError(outcome.error));
        return;
    }
  }

  async function remove(activity: ActivityDto) {
    if (confirming.current) return;
    confirming.current = true;
    let confirmed = false;
    try {
      confirmed = await confirm({
        variant: 'danger',
        title: 'Delete this activity?',
        description: `"${activity.title}" will be removed from the itinerary for everyone.`,
        confirmLabel: 'Delete activity',
        cancelLabel: 'Keep activity',
        defaultFocus: 'cancel',
      });
    } finally {
      confirming.current = false;
    }
    if (!confirmed) return;
    setNotice(null);
    const outcome = await writes.remove(activity.id);
    switch (outcome.kind) {
      case 'deleted':
        safely(() => toast.success('Activity deleted', { description: activity.title }));
        return;
      case 'missing':
        show('info', ALREADY_DELETED_MESSAGE);
        return;
      case 'uncertain':
        if (outcome.present === false) {
          safely(() => toast.info('The activity is no longer in the itinerary'));
          return;
        }
        problem(
          'Deletion not confirmed',
          outcome.refreshed ? DELETE_UNCERTAIN_MESSAGE : STATUS_NOT_RELOADED_MESSAGE,
        );
        return;
      case 'failed':
        problem('Activity not deleted', describeActivityError(outcome.error));
        return;
    }
  }

  /** Puts an activity on another day, or none: a PATCH of what changes, with its version. */
  async function reschedule(activity: ActivityDto, date: string | null) {
    // Nothing is rescheduled while an order is being saved: it would make that order stale.
    if (sendingOrder.current === userId) return;
    setNotice(null);
    setPicking(null);
    if (date === activity.date) return;
    // Without a day there are no times; with another day they stay as they are.
    const changes =
      date === null && activity.startTime ? { date, startTime: null, endTime: null } : { date };
    const done = date === null ? 'Moved to Unscheduled' : `Moved to ${formatShortDate(date)}`;
    const outcome = await writes.update(activity.id, activity.version, changes);
    switch (outcome.kind) {
      case 'updated':
        safely(() => toast.success(done, { description: activity.title }));
        return;
      case 'conflict':
        problem(
          'Not moved',
          outcome.refreshed ? MOVE_CONFLICT_MESSAGE : STATUS_NOT_RELOADED_MESSAGE,
        );
        return;
      case 'uncertain':
        if (outcome.latest && outcome.latest.date === date) {
          safely(() => toast.info('The activity is now there', { description: activity.title }));
          return;
        }
        if (outcome.latest === null) {
          problem('Not moved', ALREADY_DELETED_MESSAGE);
          return;
        }
        problem(
          'Move not confirmed',
          outcome.refreshed ? MOVE_UNCERTAIN_MESSAGE : STATUS_NOT_RELOADED_MESSAGE,
        );
        return;
      case 'missing':
        problem('Not moved', ALREADY_DELETED_MESSAGE);
        return;
      case 'failed': {
        const field =
          outcome.error instanceof ApiError
            ? mapActivityFieldErrors(outcome.error.fieldErrors).errors.date
            : undefined;
        problem('Not moved', field ?? describeActivityError(outcome.error));
        return;
      }
    }
  }

  async function unschedule(activity: ActivityDto) {
    if (activity.startTime) {
      if (confirming.current) return;
      confirming.current = true;
      let confirmed = false;
      try {
        confirmed = await confirm({
          variant: 'warning',
          title: 'Remove the times?',
          description: `An unscheduled activity has no times. "${activity.title}" will lose them.`,
          confirmLabel: 'Unschedule',
          cancelLabel: 'Keep as it is',
          defaultFocus: 'cancel',
        });
      } finally {
        confirming.current = false;
      }
      if (!confirmed) return;
    }
    // The version it had when asked: a change made meanwhile is refused, not overwritten.
    await reschedule(activity, null);
  }

  /**
   * One step up or down among the movable activities of its group, by the same rules as dragging:
   * the planned, untimed ones change places, the others keep theirs. The whole group is sent.
   */
  async function move(activity: ActivityDto, group: ActivityDto[], step: -1 | 1) {
    const slots = group.map((a) => ({ id: a.id, movable: isMovable(a) }));
    const among = stepAmong(slots, activity.id, step);
    if (sendingOrder.current === userId || among === null || !isMovable(activity)) return;
    await sendOrder(
      activity,
      withMoved(slots, activity.id, among),
      group.map((a) => a.id),
      false,
    );
  }

  /**
   * A group put in another order by dragging: shown at once, sent once, and the visible order is
   * the server's again when the answer is in. Returns whether it was taken.
   */
  const drop = (group: ActivityDto[], ids: string[], movedId: string): boolean => {
    const activity = group.find((a) => a.id === movedId);
    if (
      !activity ||
      ordering ||
      sendingOrder.current === userId ||
      sameOrder(
        ids,
        group.map((a) => a.id),
      )
    ) {
      return false;
    }
    void sendOrder(
      activity,
      ids,
      group.map((a) => a.id),
      true,
    );
    return true;
  };

  /** Sends one order, saying which order it was made from (`expected`), and tells what came of it. */
  async function sendOrder(
    activity: ActivityDto,
    ids: string[],
    expected: string[],
    showAtOnce: boolean,
  ) {
    // Two orders are never on their way at once (a drop is only taken while none is being saved).
    if (sendingOrder.current === userId) return;
    sendingOrder.current = userId;
    setNotice(null);
    setPicking(null);
    setMoved({ user: userId, id: activity.id });
    if (showAtOnce) setDropped({ user: userId, trip: tripId, ids });
    try {
      const outcome = await writes.reorder(activity.date, ids, expected);
      switch (outcome.kind) {
        case 'reordered':
          safely(() => toast.success('Order updated'));
          return;
        case 'conflict':
          problem(
            'Not reordered',
            outcome.refreshed ? ORDER_CONFLICT_MESSAGE : STATUS_NOT_RELOADED_MESSAGE,
          );
          return;
        case 'uncertain':
          if (outcome.applied) {
            safely(() => toast.info('The activities are now in that order'));
            return;
          }
          problem(
            'Order not confirmed',
            outcome.refreshed ? ORDER_UNCERTAIN_MESSAGE : STATUS_NOT_RELOADED_MESSAGE,
          );
          return;
        case 'failed':
          problem('Not reordered', describeActivityError(outcome.error));
          return;
      }
    } finally {
      sendingOrder.current = null;
      setDropped(null);
    }
  }

  const itinerary = groupActivities(shown ?? [], startDate, endDate);
  const day = selected ? dayOf(itinerary, selected) : null;
  const stops = day ? routeStops(day) : [];
  const routes = useDayRoutes(userId, tripId, selected, stops);
  /** The travel row with an open menu, and which of its menus. */
  const [legMenu, setLegMenu] = useState<{ key: string; which: LegMenu } | null>(null);
  const menuLeg = legMenu && routes.view.legs.find((l) => l.key === legMenu.key);
  if (
    legMenu !== null &&
    (!active ||
      !routes.state.shown ||
      !menuLeg ||
      (legMenu.which === 'mode' && disabled) ||
      // Its button goes with either place: it must not come back open with the place.
      (legMenu.which === 'maps' && !(menuLeg.from.place && menuLeg.to.place)))
  ) {
    setLegMenu(null);
  }

  const edit = (activityId: string) =>
    router.push(editActivityHref(tripId, activityId, selected, view));
  const add = (date: string | null) => router.push(newActivityHref(tripId, date, selected, view));

  /** The section's own box, measured in every state: loading too, so the layout is known early. */
  const measuredBox = (children: ReactNode) => (
    <View
      testID="itinerary-workspace"
      style={styles.section}
      // A hidden section measures 0: that says nothing about the room there will be.
      onLayout={(e) => {
        const next = e.nativeEvent.layout.width;
        if (next > 0) setWidth(next);
      }}
    >
      {children}
    </View>
  );

  if (result.unavailable) {
    return measuredBox(
      <EmptyState
        loading
        title="Checking your access to this trip"
        action={<Button label="Try again" variant="secondary" onPress={result.refetch} />}
      />,
    );
  }
  if (result.failed) {
    return measuredBox(
      <LoadError
        title="Could not load the itinerary"
        description="Check your connection and try again."
        onRetry={result.refetch}
      />,
    );
  }
  if (!result.activities) return measuredBox(<EmptyState loading title="Loading itinerary" />);

  const outsideCount = itinerary.outside.reduce((sum, d) => sum + countOf(d), 0);

  const crossesYears = startDate.slice(0, 4) !== endDate.slice(0, 4);
  const firstDay = parseIsoParts(startDate);
  const lastDay = parseIsoParts(endDate);
  /** Manual order for one activity: nothing at the end of its group, or while one of it saves. */
  const steps = (activity: ActivityDto) => {
    const group = manualGroup(itinerary, activity);
    if (!group || group.some((a) => writes.busy.has(a.id))) return {};
    if (!isMovable(activity)) return {};
    const slots = group.map((a) => ({ id: a.id, movable: isMovable(a) }));
    return {
      onMoveUp:
        stepAmong(slots, activity.id, -1) !== null
          ? () => void move(activity, group, -1)
          : undefined,
      onMoveDown:
        stepAmong(slots, activity.id, 1) !== null ? () => void move(activity, group, 1) : undefined,
    };
  };

  const card = (activity: ActivityDto, showDate = false, handle: ReactNode = null) => (
    <ActivityCard
      key={activity.id}
      activity={activity}
      showDate={showDate}
      dragHandle={handle}
      pending={
        writes.busy.has(activity.id) ||
        (ordering && moved?.user === userId && moved.id === activity.id)
      }
      schedulingBlocked={ordering}
      onSchedule={(a) => {
        setNotice(null);
        setPicking({ id: a.id, version: a.version, day: selected });
      }}
      onUnschedule={(a) => void unschedule(a)}
      {...steps(activity)}
      picker={
        picking?.id === activity.id && firstDay && lastDay ? { min: firstDay, max: lastDay } : null
      }
      onPickDate={(a, date) => void reschedule(a, date)}
      onCancelPick={() => setPicking(null)}
      disabled={disabled}
      onStatus={(a, status) => void changeStatus(a, status)}
      onEdit={(a) => edit(a.id)}
      onDelete={(a) => void remove(a)}
      onRemovedWithFocus={keepFocus}
      onShowOnMap={mapSupported && width > 0 && isDrawable(activity) ? showOnMap : undefined}
      // Beside the map the card itself selects its marker; elsewhere a small button does.
      selectsOnMap={split}
      marker={map.content.entries.find((e) => e.activityId === activity.id)?.number ?? null}
      // A card shows a selection only beside the map.
      selected={split ? map.selected?.activityId === activity.id : undefined}
      reveal={reveal === activity.id}
      onRevealed={() => setReveal(null)}
      menu={menu?.id === activity.id ? menu.which : null}
      onMenu={(which) => {
        if (which) setLegMenu(null);
        setMenu((open) => {
          if (which) return { id: activity.id, which };
          // A late close from a card never takes down another card's menu.
          return open?.id === activity.id ? null : open;
        });
      }}
    />
  );
  const dayOrder = day ? [...day.timed, ...day.untimed] : [];
  /** The way on from an activity of the day, while routes are shown. */
  const travelAfter = (activity: ActivityDto) => {
    if (!routes.state.shown) return null;
    const travel = routes.view.legs.find((l) => l.from.id === activity.id);
    if (!travel) return null;
    const next = dayOrder[dayOrder.findIndex((a) => a.id === activity.id) + 1];
    return (
      <TravelRow
        travel={travel}
        dayMode={routes.state.mode}
        loading={routes.loading}
        disabled={disabled}
        naming={next?.id !== travel.to.id}
        menu={legMenu?.key === travel.key ? legMenu.which : null}
        onMenu={(which, open) => {
          if (open) setMenu(null);
          setLegMenu((current) => {
            if (open) return { key: travel.key, which };
            // A late close never takes down another menu.
            return current?.key === travel.key && current.which === which ? null : current;
          });
        }}
        onMode={(mode) => routes.setLegMode(travel.key, mode)}
      />
    );
  };
  const list = (label: string, items: ActivityDto[], showDate = false) => (
    <View role="list" aria-label={label} accessibilityLabel={label} style={styles.list}>
      {items.map((a) => (
        <Fragment key={a.id}>
          {card(a, showDate)}
          {travelAfter(a)}
        </Fragment>
      ))}
    </View>
  );
  /** Untimed activities: the planned ones can be dragged by their handle (see `ReorderableList`). */
  const orderable = (label: string, items: ActivityDto[]) => (
    <ReorderableList
      label={label}
      rows={items.map((a) => ({ id: a.id, movable: isMovable(a), label: a.title }))}
      disabled={disabled || ordering || items.some((a) => writes.busy.has(a.id))}
      onLift={() => {
        setMenu(null);
        setLegMenu(null);
        setPicking(null);
      }}
      // Runs when a row is dropped, never while rendering: the compiler's ref check cannot tell.
      // eslint-disable-next-line react-hooks/refs
      onCommit={(ids, movedId) => drop(items, ids, movedId)}
      renderRow={(id, handle) => {
        const a = items.find((x) => x.id === id);
        return a ? (
          <>
            {card(a, false, handle)}
            {travelAfter(a)}
          </>
        ) : null;
      }}
    />
  );
  const dayPicker =
    day && selected ? (
      <DayPicker
        panelId={dayPanel}
        days={days}
        selected={selected}
        countFor={(date) => activeOf(dayOf(itinerary, date))}
        cancelledFor={(date) => cancelledOf(dayOf(itinerary, date))}
        onSelect={(date) => router.setParams({ day: date })}
      />
    ) : null;
  const panelProps = selected
    ? {
        role: 'tabpanel' as const,
        id: dayPanel,
        'aria-labelledby': dayTabId(dayPanel, selected),
      }
    : null;
  /** A section's title and count, with its one action beside it (below it when too narrow). */
  const heading = (title: string, count: number, action?: ReactNode, cancelled = 0) => (
    <SectionHeader title={title} detail={dayCountLabel(count, cancelled)} action={action} />
  );

  // What a travel row on screen already warns about is not said again among the insights.
  const shownOverlaps = new Set(
    routes.state.shown
      ? routes.view.legs
          .filter((l) => l.leg?.warning?.type === 'OVERLAP')
          .map((l) => pairOf(l.from.id, l.to.id))
      : [],
  );
  // Only where there is something to put in another order.
  const canOptimize = day !== null && day.untimed.filter((a) => a.status === 'PLANNED').length > 1;

  const pinned = result.activities.flatMap((a) => (a.place ? [a.place.attribution] : []));

  const viewSwitchControl = narrow ? (
    <ChipGroup
      label="Itinerary view"
      kind="segmented"
      value={view}
      onChange={(next) => {
        showView(next);
        if (next === 'map') setMapChosen((n) => n + 1);
      }}
      options={[
        { value: 'list', label: 'List' },
        { value: 'map', label: 'Map' },
      ]}
    />
  ) : null;
  // The whole trip's count, said as such: the day's own count is under the day's heading.
  const tripActive = result.activities.filter((a) => a.status !== 'CANCELLED').length;
  const tripCancelled = result.activities.length - tripActive;
  // Phones: the switch and the count on one row, the insights on the next. Wider: one row.
  const twoRows = width > 0 && width < ONE_ROW_TOOLBAR;
  const tripStatus = (
    // Beside the insights it takes only its own width: the summary gets the rest of the row.
    <View style={[styles.status, !twoRows && styles.statusBeside]}>
      <Text
        variant="caption"
        color="muted"
        style={styles.count}
        accessibilityLabel={`${dayCountLabel(tripActive, tripCancelled)} in this trip`}
      >
        {/* Phones: two short lines rather than one broken in the middle of "1 cancelled". */}
        {`${tripActive} in trip${tripCancelled > 0 ? `${twoRows ? '\n' : ' · '}${tripCancelled} cancelled` : ''}`}
      </Text>
      <IconButton
        ref={reloadButton}
        icon="refresh"
        label="Reload itinerary"
        onPress={() => {
          setNotice(null);
          result.refetch();
        }}
        loading={result.isRefreshing}
      />
    </View>
  );
  /**
   * What is about the whole itinerary: the view, the insights, the trip's count and reload. With
   * the map alone on a phone it stays at the top of the screen (web), so List is always in reach.
   */
  const toolbar = (
    <View
      ref={viewSwitch}
      style={[styles.toolbarBlock, mapOnly && Platform.OS === 'web' ? stickyBar : null]}
    >
      {twoRows ? (
        <View style={styles.toolbar}>
          {viewSwitchControl}
          {tripStatus}
        </View>
      ) : null}
      <InsightsPanel
        // Closed again for another account or trip.
        key={owner}
        tripId={tripId}
        result={insights}
        activities={result.activities}
        selected={selected}
        days={days}
        shownOverlaps={shownOverlaps}
        active={active}
        onOpenActivity={edit}
        onSelectDay={(date) => router.setParams({ day: date })}
        leading={twoRows ? undefined : viewSwitchControl}
        trailing={twoRows ? undefined : tripStatus}
        hidden={mapOnly}
      />
    </View>
  );

  return measuredBox(
    <>
      {/* Not beside the map: above everything, where it can stay in view with the map alone. */}
      {split ? null : toolbar}
      {/* One tree for every layout: only the styles change, so the map is never made again. */}
      <View style={split ? styles.split : styles.stack}>
        {/* The toolbar and the days head the list: beside the map this lets it start at the top. */}
        <View style={[styles.stack, split && styles.listColumn]}>
          {split ? toolbar : null}
          {result.refreshFailed ? (
            <Banner
              tone="error"
              message="Showing the saved itinerary. We couldn't refresh it."
              action={
                <Button
                  label="Try again"
                  variant="secondary"
                  onPress={() => {
                    // This banner goes as the read starts: the focus moves to the button that stays.
                    keepFocus();
                    setNotice(null);
                    result.refetch();
                  }}
                />
              }
            />
          ) : null}
          {notice && notice.user === userId ? (
            <Banner tone={notice.tone} message={notice.message} />
          ) : null}
          {dayPicker}
          <View style={mapOnly ? styles.hidden : styles.stack}>
            {day && selected ? (
              <View
                style={styles.group}
                // With only the map on screen, the map is what the day's tab shows.
                {...(mapOnly ? null : panelProps)}
              >
                {heading(
                  `Day ${days.indexOf(selected) + 1} · ${formatShortDate(selected) ?? selected}${
                    // The strip has no month row: a trip across two years says which one.
                    crossesYears ? ` ${selected.slice(0, 4)}` : ''
                  }`,
                  activeOf(day),
                  <View
                    style={styles.dayActions}
                    onLayout={(e) => setActionsWidth(e.nativeEvent.layout.width)}
                  >
                    {/* Two actions of one size; the outlined one is the quieter, the day's primary stays one. */}
                    <View style={styles.dayAction}>
                      <Button
                        label="Suggest activities"
                        accessibilityLabel="Suggest activities"
                        accessibilityHint="Opens choices for days, pace and interests. Nothing is added until you confirm."
                        variant="secondary"
                        icon={actionIcons ? 'compass-outline' : undefined}
                        onPress={() => router.push(suggestActivitiesHref(tripId, selected, view))}
                        disabled={disabled || ordering}
                      />
                    </View>
                    <View style={styles.dayAction}>
                      <Button
                        label="Add activity"
                        accessibilityLabel="Add activity to this day"
                        icon={actionIcons ? 'add' : undefined}
                        onPress={() => add(selected)}
                        disabled={disabled || ordering}
                      />
                    </View>
                  </View>,
                  cancelledOf(day),
                )}
                {countOf(day) === 0 ? (
                  <EmptyState compact title="Nothing planned for this day yet." />
                ) : activeOf(day) === 0 ? (
                  // Not empty: the cancelled ones stay below, dimmed, with their history.
                  <EmptyState compact title="Everything planned for this day was cancelled." />
                ) : null}
                {stops.length > 1 ? (
                  <RouteBar key={selected} routes={routes} disabled={disabled} />
                ) : stops.length === 1 ? (
                  // Only said where a second activity would make routes possible.
                  <Text variant="caption" color="muted">
                    Routes need two activities on this day that are not cancelled.
                  </Text>
                ) : null}
                {day.timed.length > 0 ? list('Timed activities', day.timed) : null}
                {day.untimed.length > 0 ? (
                  <>
                    <View style={styles.groupHead}>
                      <Text variant="label" color="muted">
                        No set time
                      </Text>
                      {canOptimize && selected ? (
                        <Button
                          label="Optimize day"
                          accessibilityLabel="Optimize the order of this day"
                          variant="ghost"
                          onPress={() => router.push(optimizeDayHref(tripId, selected, view))}
                          disabled={disabled || ordering}
                        />
                      ) : null}
                    </View>
                    {orderable('Activities without a time', day.untimed)}
                  </>
                ) : null}
                {stops.length > 1 ? <RouteCredits routes={routes} /> : null}
              </View>
            ) : null}

            <View style={[styles.group, styles.divided]}>
              {heading(
                'Unscheduled',
                itinerary.unscheduled.length,
                <Button
                  label="Add idea"
                  accessibilityLabel="Add unscheduled activity"
                  variant="secondary"
                  onPress={() => add(null)}
                  disabled={disabled}
                />,
              )}
              {itinerary.unscheduled.length === 0 ? (
                <EmptyState compact title="Ideas without a day yet will appear here." />
              ) : (
                orderable('Unscheduled activities', itinerary.unscheduled)
              )}
            </View>

            {outsideCount > 0 ? (
              <View style={[styles.group, styles.divided]}>
                {heading('Outside trip dates', outsideCount)}
                <Text color="muted">
                  The trip dates changed. Use Move to day to bring these back into the trip.
                </Text>
                {list(
                  'Activities outside the trip dates',
                  itinerary.outside.flatMap((d) => [...d.timed, ...d.untimed]),
                  true,
                )}
              </View>
            ) : null}
          </View>
        </View>
        {mapSupported && mapMade === owner ? (
          <View
            style={
              mapShown ? (split ? [styles.mapColumn, sticky(windowHeight)] : null) : styles.hidden
            }
          >
            <ItineraryMap
              // Nothing of one account or trip is carried to another.
              key={owner}
              map={map}
              routes={routes}
              activities={result.activities}
              day={selected}
              visible={onTrip && inSection && mapShown}
              // What is left of the window under the controls above the map and, on a phone, over
              // the page's bottom edge: the map credits must not end up behind anything.
              height={
                split
                  ? clamp(windowHeight - SPLIT_MAP_CHROME, 360, 960)
                  : clamp(windowHeight - NARROW_MAP_CHROME, 280, 760)
              }
              summary={!split}
              onPicked={picked}
              onEdit={edit}
              focusRequest={focusMap}
              {...(mapOnly && selected ? panelProps : null)}
            />
          </View>
        ) : null}
      </View>

      {/* Names and pins that came from a place search must be credited where they are shown. */}
      {pinned.length > 0 ? (
        <PlaceAttribution label="Location data:" credits={savedCredits(pinned)} />
      ) : null}
    </>,
  );
}

/** Web: the element that scrolls the page around `node` (the screen's scroll view, or the page). */
function scrollParent(node: Element | null): Element | null {
  if (typeof document === 'undefined') return null;
  for (let at = node?.parentElement ?? null; at && at !== document.body; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight) {
      return at;
    }
  }
  return document.scrollingElement;
}

/** The section's width as the window leaves it, before it is measured. */
function estimateWidth(windowWidth: number, padding: number, isWide: boolean) {
  // Wide web pages keep room for a scrollbar (`stableScrollbar`): never guess wider than it is.
  const scrollbar = Platform.OS === 'web' && isWide ? SCROLLBAR_ALLOWANCE : 0;
  return Math.max(0, Math.min(windowWidth - 2 * padding - scrollbar, WORKSPACE_MAX_WIDTH));
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  toolbarBlock: { gap: spacing.xs },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.sm,
    // The buttons are touch targets: the row takes no more room than they do.
    marginVertical: -spacing.xs,
  },
  // Takes what the switch leaves (basis 0: it never wraps to a row of its own); on phones its count
  // is two short lines when some are cancelled.
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 0,
    gap: spacing.xs,
  },
  count: { flexShrink: 1, textAlign: 'right' },
  statusBeside: { flexGrow: 0, flexBasis: 'auto', flexShrink: 0 },
  stack: { gap: spacing.md },
  split: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg },
  // About 40% and 60%. The cards stop widening on large screens: the rest is the map's.
  listColumn: { flexBasis: '40%', flexGrow: 0, flexShrink: 0, minWidth: 360, maxWidth: 600 },
  mapColumn: { flex: 1, minWidth: 0, alignSelf: 'flex-start' },
  hidden: { display: 'none' },
  // A part of the list (the day, Unscheduled): a heading and its activities, with no box around.
  group: { gap: spacing.sm },
  divided: {
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  list: { gap: spacing.sm },
  // Suggest and Add: two actions of one size. Beside the day's title when there is room; below it
  // they share the width equally, and where two do not fit in a row each takes a row of its own.
  dayActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    gap: spacing.sm,
    flexGrow: 1,
    flexBasis: 300,
    maxWidth: 400,
  },
  dayAction: { flexGrow: 1, flexBasis: 150, minWidth: 0 },
  // The heading of the activities that can be reordered, with what reorders them.
  groupHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.sm,
    // The button is as tall as a touch target: it takes no extra room around the heading.
    marginVertical: -spacing.xs,
  },
});
