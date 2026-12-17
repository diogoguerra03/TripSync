import { useQueryClient } from '@tanstack/react-query';
import {
  Link,
  router,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useNavigation,
  usePreventRemove,
} from 'expo-router';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type ComponentRef,
} from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';

import {
  DELETE_ACCESSIBLE_MESSAGE,
  describeDeleteError,
  DELETE_UNCERTAIN_MESSAGE,
  TRIP_INACCESSIBLE_MESSAGE,
  TRIP_UNAVAILABLE_MESSAGE,
} from '@/api/describeError';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { UnderlineTabs } from '@/components/navigation/UnderlineTabs';
import { useSectionEntrance } from '@/components/navigation/useSectionEntrance';
import { Screen } from '@/components/Screen';
import { refetchActive, tripRefreshKeys } from '@/features/trips/refreshQueries';
import { useAuth } from '@/features/auth/AuthProvider';
import { dropBookings } from '@/features/bookings/bookingCache';
import { BookingsSection } from '@/features/bookings/BookingsSection';
import { dropChecklists } from '@/features/checklists/checklistCache';
import { ChecklistsSection } from '@/features/checklists/ChecklistsSection';
import { ExpensesSection } from '@/features/expenses/ExpensesSection';
import { dropFinance } from '@/features/expenses/financeCache';
import { deleteWarning, leaveWarning, readForWarning } from '@/features/expenses/warnings';
import { parseTab, type ExpensesTab } from '@/features/expenses/hrefs';
import { parseView, type ItineraryView } from '@/features/itinerary/hrefs';
import { ItinerarySection } from '@/features/itinerary/ItinerarySection';
import { dropItinerary } from '@/features/itinerary/itineraryCache';
import { mapSupported } from '@/features/maps/TripMap';
import { MembersSection } from '@/features/members/MembersSection';
import { LiveNotice } from '@/features/realtime/LiveNotice';
import {
  describeLeaveError,
  LEAVE_CANCEL_LABEL,
  LEAVE_CONFIRM_DESCRIPTION,
  LEAVE_CONFIRM_TITLE,
  LEAVE_FAILED_TITLE,
  LEAVE_LABEL,
  LEAVE_STILL_MEMBER_MESSAGE,
  LEAVE_UNKNOWN_MESSAGE,
  LEFT_MESSAGE,
} from '@/features/members/messages';
import { useCollaboration } from '@/features/members/useCollaboration';
import {
  colors,
  DISABLED_OPACITY,
  focusRing,
  MAX_CONTENT_WIDTH,
  MIN_TOUCH,
  radii,
  spacing,
  useLayout,
} from '@/theme';

import { isTripOwner, mapTripDetails } from './mapTrip';
import { parseSection, SECTIONS, type Section } from './sections';
import { TripActionsMenu } from './TripActionsMenu';
import { TripNav } from './TripNav';
import { TripOverview } from './TripOverview';
import { useDeleteTrip, type DeleteOutcome } from './useDeleteTrip';
import { useLeaveTrip } from './useLeaveTrip';
import { useTrip } from './useTrip';

const editHref = (id: string) => `/trips/${encodeURIComponent(id)}/edit` as const;

/** The sections in the order they are drawn: a later one comes in from the right. */
const ORDER = SECTIONS.map((entry) => entry.value);
/** From this window width the header row holds the live-updates notice (see `inlineLive`). */
export const INLINE_LIVE_MIN_WIDTH = 1024;

/** A toast is a courtesy: if it cannot be shown, what it accompanies (a state, a navigation) still happens. */
function safely(action: () => unknown) {
  try {
    action();
  } catch {
    // Nothing to do.
  }
}

/** "Back to My Trips" always means My Trips, not whichever page the history happens to hold. */
const backToList = () => router.navigate('/');

/** The way back to My Trips, beside the trip's name. */
function BackToTrips({ disabled }: { disabled?: boolean }) {
  const [focused, setFocused] = useState(false);
  const back = (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel="My Trips"
      accessibilityHint="Goes back to your trips"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      // Link's Slot needs a plain style object (no array/function) on its child.
      style={StyleSheet.flatten([
        styles.backLink,
        disabled && styles.backDisabled,
        focused && Platform.OS !== 'web' && styles.backFocused,
      ])}
    >
      <Icon name="chevron-back" color={colors.primary} size={24} />
    </Pressable>
  );
  return (
    <View role="navigation" aria-label="Breadcrumb">
      {/* No Link while disabled: on the web its `href` would still be followed (a page load). */}
      {disabled ? (
        back
      ) : (
        <Link href="/" asChild>
          {back}
        </Link>
      )}
    </View>
  );
}

export function TripDetailsScreen() {
  const params = useLocalSearchParams<{
    id: string;
    section?: string;
    day?: string;
    view?: string;
    tab?: string;
  }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const section = parseSection(params.section);
  const day = Array.isArray(params.day) ? params.day[0] : params.day;
  // Everything below belongs to one trip: another id starts from scratch (no leftover state).
  const view = parseView(params.view);
  const tab = parseTab(params.tab);
  return <TripDetailsPage key={id} id={id} section={section} day={day} view={view} tab={tab} />;
}

function TripDetailsPage({
  id,
  section,
  day,
  view,
  tab,
}: {
  id: string;
  section: Section;
  day?: string;
  view: ItineraryView;
  tab: ExpensesTab;
}) {
  // A section is mounted when first shown and then kept (hidden), so switching does not throw away
  // what it was doing or saying. The hidden one asks the server nothing.
  const [visited, setVisited] = useState<Record<Section, boolean>>({
    overview: section === 'overview',
    itinerary: section === 'itinerary',
    bookings: section === 'bookings',
    expenses: section === 'expenses',
    checklists: section === 'checklists',
    members: section === 'members',
  });
  if (!visited[section]) setVisited({ ...visited, [section]: true });
  // The section just chosen fades and slides in; the one left is hidden at once.
  const entrance = useSectionEntrance(section, ORDER);
  const { isWide, windowWidth } = useLayout();
  // The live-updates notice goes in the header row where that row has room to spare; on narrower
  // screens it would squeeze the trip's title onto another line (and so move the page anyway).
  const inlineLive = windowWidth >= INLINE_LIVE_MIN_WIDTH;
  // The page under the trip's bar and its More sheet (made inert while the sheet is open).
  const pageRef = useRef<ComponentRef<typeof View>>(null);
  const queryClient = useQueryClient();
  // `replaceParams` is missing from the default navigation type of the hook.
  const navigation = useNavigation<{ replaceParams: (params: Record<string, string>) => void }>();
  const userId = useAuth().user?.id ?? null;
  const toast = useToast();
  const { confirm } = useAlert();
  const focused = useIsFocused();
  // Only the page being looked at asks the server. A page left behind (another tab, the Edit dialog
  // on top, a trip that was just deleted) stays quiet and asks again when it is shown again: so it
  // can never stay stuck on a state that was true when it was left, and a trip that is gone for
  // this account is simply found to be gone (404) the next time.
  const leaving = useLeaveTrip(id);
  const { forget: forgetLeft } = leaving;
  // Set once this account is out of the trip, until the page is left: nothing about it is asked
  // for again meanwhile, so leaving does not also announce a lost access.
  const [departed, setDeparted] = useState<string | null>(null);
  const [leaveProblem, setLeaveProblem] = useState<{ user: string | null; message: string } | null>(
    null,
  );
  const gone = departed === `${userId}:${id}`;
  const quiet = leaving.busy || gone;
  const result = useTrip(id, { enabled: focused && !quiet });
  // The trip is not accessible any more: the sections are gone by now, and so is their data.
  useEffect(() => {
    if (!result.unavailable) return;
    dropItinerary(queryClient, userId, id);
    dropFinance(queryClient, userId, id);
    dropChecklists(queryClient, userId, id);
    dropBookings(queryClient, userId, id);
  }, [result.unavailable, queryClient, userId, id]);
  const del = useDeleteTrip(id);
  const { forget } = del;
  // A refusal (the only outcome kept here): everything uncertain is in `del.status`.
  const [refusal, setRefusal] = useState<string | null>(null);
  /** The itinerary shows its map alone (a phone, map view, loaded): the trip's bar steps aside. */
  const [itineraryMapOnly, setItineraryMapOnly] = useState(false);
  const confirming = useRef(false);
  // The balances are being read for a confirmation, and it is taking a moment.
  const [checkingMoney, setCheckingMoney] = useState(false);
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);
  /**
   * The figures a confirmation mentions. Undefined: the page or the account is not the one that
   * asked any more, so nothing is to be asked. Null: they could not be read, which never stops the
   * action.
   */
  async function moneyForWarning() {
    const asker = userId;
    const summary = await readForWarning(asker, id, () => setCheckingMoney(true));
    setCheckingMoney(false);
    return looking.current && currentUser.current === asker ? summary : undefined;
  }
  const goneOnBlur = useRef(false);
  const leftOnBlur = useRef(false);
  // Whether the user is looking at THIS trip's page right now: it is the focused screen and still
  // mounted (opening another trip replaces this page, whose screen stays focused). A request that
  // outlives the page reads it when it finishes, so it knows whether to navigate or to speak up.
  const looking = useRef(focused);
  useEffect(() => {
    looking.current = focused;
    return () => {
      looking.current = false;
    };
  }, [focused]);

  // The one reminder about an uncertain delete of this trip (stable id: never two, see `remind`).
  const checkToastId = `trip-delete-check:${id}`;
  const trip = result.trip ? mapTripDetails(result.trip) : null;
  const isOwner = trip !== null && isTripOwner(trip, userId);
  const busy = del.busy || leaving.busy;
  // Members and invitations live here, not in their section: whichever section is looked at, a
  // request under way keeps its lock and a lost role is still acted on.
  const onRefresh = useCallback(
    () => refetchActive(queryClient, tripRefreshKeys(userId, id, section)),
    [queryClient, userId, id, section],
  );
  const collaboration = useCollaboration(id, {
    confirming,
    isOwner: trip ? isOwner : null,
    active: focused && !quiet && trip !== null && section === 'members',
    disabled: busy,
  });
  // An ownership transfer: editing, deleting and leaving wait for it.
  const transferring = collaboration.transferring !== null;
  // The day last looked at, so that it is still there after a visit to another section.
  const lastDay = useRef(day);
  const lastView = useRef(view);
  const lastTab = useRef(tab);

  /** Changes this page's address in place: no history entry, so Back leaves the trip. */
  function openSection(next: Section) {
    if (next === section) return;
    if (section === 'itinerary') {
      lastDay.current = day;
      lastView.current = view;
    }
    if (section === 'expenses') lastTab.current = tab;
    // The params are replaced, not merged: what the new address does not say is gone from it
    // (merging `undefined` would leave "day=undefined" behind). Only the itinerary has a day and a
    // view.
    const shownDay = next === 'itinerary' ? lastDay.current : undefined;
    navigation.replaceParams({
      id,
      ...(next === 'overview' ? null : { section: next }),
      ...(shownDay ? { day: shownDay } : null),
      ...(next === 'itinerary' && lastView.current === 'map' ? { view: 'map' } : null),
      ...(next === 'expenses' && lastTab.current !== 'expenses' ? { tab: lastTab.current } : null),
    });
  }

  /** Expenses, balances or statistics, kept in the address like the section: no history entry. */
  function openTab(next: ExpensesTab) {
    navigation.replaceParams({
      id,
      section: 'expenses',
      ...(next === 'expenses' ? null : { tab: next }),
    });
  }

  // The cached entry of a trip that is gone is removed once the page is left (not before: it would
  // be fetched again while still on screen), so coming back to it asks the server and shows the
  // accurate answer instead of the old content.
  useFocusEffect(
    useCallback(
      () => () => {
        // A problem with leaving belongs to this visit, not to the next one.
        setLeaveProblem(null);
        if (goneOnBlur.current) {
          goneOnBlur.current = false;
          forget();
        }
        if (leftOnBlur.current) {
          leftOnBlur.current = false;
          forgetLeft();
          setDeparted(null);
        }
      },
      [forget, forgetLeft],
    ),
  );

  // The reminder is only right while the trip's page is out of sight and the state is still
  // uncertain. Looking at the page shows the state itself, and a request that starts (a new delete,
  // Check again) or a state that is cleared (Keep using this trip) makes it wrong: all of those
  // take it down. (Resolutions that navigate dismiss it in `leave`.)
  const { status: delStatus } = del;
  useEffect(() => {
    if (focused || (delStatus !== 'unknown' && delStatus !== 'accessible')) {
      toast.dismiss(checkToastId);
    }
  }, [focused, delStatus, toast, checkToastId]);

  // While a delete runs, a removal of this screen from its navigator is refused. (The tab bar
  // switches tabs without removing anything, so it cannot be stopped here: the request then just
  // finishes in the background and reports with a toast, see `finish`.)
  usePreventRemove(busy, () => {});

  /** Leaves for My Trips after the trip is gone for this account. */
  function leave(kind: 'deleted' | 'unavailable') {
    safely(() => {
      toast.dismiss(checkToastId);
      if (kind === 'deleted') {
        // The user's own action: not one of the trip's messages that a lost access takes away.
        toast.success('Trip deleted', {
          description: trip?.name,
          id: `trip-deleted:${id}`,
          scope: undefined,
        });
      } else {
        toast.info('Trip no longer accessible', {
          description: TRIP_INACCESSIBLE_MESSAGE,
          id: `trip-gone:${id}`,
        });
      }
    });
    // Only take the user somewhere if they are still looking at this page.
    if (looking.current) {
      goneOnBlur.current = true;
      router.navigate('/');
    } else {
      forget();
    }
  }

  /**
   * An uncertain result of a delete must not vanish if the user is somewhere else when it comes in:
   * the state itself is kept (`del.status`, shown on this page whenever it is shown), and a
   * toast says so wherever they are. It stays until the state changes or the trip's page is shown
   * again (see the effect above), and goes with the session (the toast provider clears everything
   * when the user changes).
   */
  function remind(title: string, message: string) {
    if (looking.current) return;
    safely(() =>
      toast.warning(title, {
        description: `${message} Open "${trip?.name ?? 'the trip'}" to check again.`,
        id: checkToastId,
        persistent: true,
      }),
    );
  }

  function finish(outcome: DeleteOutcome) {
    switch (outcome.kind) {
      case 'deleted':
      case 'unavailable':
        leave(outcome.kind);
        return;
      case 'accessible':
        remind('Trip still accessible', DELETE_ACCESSIBLE_MESSAGE);
        return;
      case 'unknown':
        remind('Delete not confirmed', DELETE_UNCERTAIN_MESSAGE);
        return;
      case 'failed': {
        const message = describeDeleteError(outcome.error);
        setRefusal(message);
        if (!looking.current) {
          safely(() => toast.error('Trip not deleted', { description: message }));
        }
        return;
      }
      case 'ignored':
        return;
    }
  }

  async function onLeave() {
    if (!trip || confirming.current || busy || transferring) return;
    confirming.current = true;
    setLeaveProblem(null);
    let confirmed = false;
    try {
      const money = await moneyForWarning();
      if (money === undefined) return;
      confirmed = await confirm({
        variant: 'danger',
        title: LEAVE_CONFIRM_TITLE,
        description: [LEAVE_CONFIRM_DESCRIPTION, leaveWarning(money)].filter(Boolean).join(' '),
        confirmLabel: LEAVE_LABEL,
        cancelLabel: LEAVE_CANCEL_LABEL,
        defaultFocus: 'cancel',
      });
    } finally {
      confirming.current = false;
    }
    if (!confirmed) return;
    const outcome = await leaving.leave();
    switch (outcome.kind) {
      case 'left':
      case 'unavailable':
        safely(() => {
          if (outcome.kind === 'left') {
            toast.success(LEFT_MESSAGE, {
              description: trip.name,
              id: `trip-left:${id}`,
              scope: undefined,
            });
          } else {
            toast.info('Trip no longer accessible', {
              description: TRIP_INACCESSIBLE_MESSAGE,
              id: `trip-gone:${id}`,
            });
          }
        });
        // Only take the user somewhere if they are still looking at this page.
        if (looking.current) {
          setDeparted(`${userId}:${id}`);
          leftOnBlur.current = true;
          router.navigate('/');
        } else {
          forgetLeft();
        }
        return;
      case 'stillMember':
      case 'unknown':
      case 'failed': {
        const message =
          outcome.kind === 'failed'
            ? describeLeaveError(outcome.error)
            : outcome.kind === 'stillMember'
              ? LEAVE_STILL_MEMBER_MESSAGE
              : LEAVE_UNKNOWN_MESSAGE;
        setLeaveProblem({ user: userId, message });
        if (!looking.current) {
          safely(() => toast.error(LEAVE_FAILED_TITLE, { description: message }));
        }
        return;
      }
      case 'ignored':
        return;
    }
  }

  async function onDelete() {
    if (!trip || confirming.current || busy || transferring) return;
    confirming.current = true;
    setRefusal(null);
    let confirmed = false;
    try {
      const money = await moneyForWarning();
      if (money === undefined) return;
      const warning = deleteWarning(money);
      confirmed = await confirm({
        variant: 'danger',
        title: warning.unsettled ? 'Delete a trip with unsettled balances?' : 'Delete this trip?',
        description: `"${trip.name}" will be permanently deleted. This cannot be undone. ${warning.message}`,
        confirmLabel: 'Delete trip',
        cancelLabel: 'Keep trip',
        defaultFocus: 'cancel',
      });
    } finally {
      confirming.current = false;
    }
    if (!confirmed) return;
    safely(() => toast.dismiss(checkToastId));
    finish(await del.remove());
  }

  async function onCheck() {
    setRefusal(null);
    safely(() => toast.dismiss(checkToastId));
    finish(await del.check());
  }

  const ids = useId();
  const tabId = (value: Section) => `${ids}-tab-${value}`;
  const panelId = (value: Section) => `${ids}-panel-${value}`;
  // Wide: the panels of the tab row. Phones: the bar's sections are named regions (there are no
  // tabs to be labelled by; the bar's current item says which one is shown).
  const panelProps = (value: Section) =>
    isWide
      ? { role: 'tabpanel' as const, id: panelId(value), 'aria-labelledby': tabId(value) }
      : {
          role: 'region' as const,
          id: panelId(value),
          'aria-label': SECTIONS.find((entry) => entry.value === value)?.label,
        };

  let body: ReactNode;
  /** The header's menu: only beside a trip that is shown. */
  let actions: ReactNode;
  if (result.isLoading) {
    body = <EmptyState loading title="Loading trip" />;
  } else if (result.unavailable) {
    body = (
      <EmptyState
        icon={<Icon name="alert-circle-outline" color={colors.primary} size={32} />}
        title="Trip not found"
        description={TRIP_UNAVAILABLE_MESSAGE}
        action={<Button label="Back to My Trips" onPress={backToList} />}
      />
    );
  } else if (result.error || !trip) {
    body = (
      <LoadError
        title="Could not load this trip"
        description="Check your connection and try again."
        onRetry={result.refetch}
      >
        <Button label="Back to My Trips" variant="secondary" onPress={backToList} />
      </LoadError>
    );
  } else {
    const pending = del.status === 'unknown' || del.status === 'accessible';
    actions = gone ? null : (
      <TripActionsMenu
        isOwner={isOwner}
        canDelete={!pending}
        active={focused}
        disabled={transferring}
        pending={busy}
        context={`${userId}:${section}`}
        onEdit={() => router.push(editHref(id))}
        onDelete={() => void onDelete()}
        onLeave={() => void onLeave()}
      />
    );
    // Notices about the trip, above its sections.
    const notices = (
      <>
        {/* Large screens: in the header row instead, where arriving late moves nothing. */}
        {inlineLive ? null : <LiveNotice />}
        {result.isRefreshing ? <Banner tone="info" message="Refreshing this trip..." /> : null}
        {checkingMoney ? <Banner tone="info" message="Checking balances..." /> : null}
        {result.refreshFailed ? (
          <Banner
            tone="error"
            message="Showing saved details. We couldn't refresh this trip."
            action={<Button label="Try again" variant="secondary" onPress={result.refetch} />}
          />
        ) : null}
        {del.status === 'deleting' ? <Banner tone="info" message="Deleting this trip..." /> : null}
        {del.status === 'verifying' ? (
          <Banner tone="info" message="Checking whether the trip still exists..." />
        ) : null}
        {del.status === 'unknown' ? (
          <Banner
            tone="error"
            message={DELETE_UNCERTAIN_MESSAGE}
            action={
              <Button label="Check again" variant="secondary" onPress={() => void onCheck()} />
            }
          />
        ) : null}
        {del.status === 'accessible' ? (
          <Banner
            tone="info"
            message={DELETE_ACCESSIBLE_MESSAGE}
            announce
            action={
              <>
                <Button label="Check again" variant="secondary" onPress={() => void onCheck()} />
                <Button label="Keep using this trip" variant="ghost" onPress={del.dismiss} />
              </>
            }
          />
        ) : null}
        {refusal ? <Banner tone="error" message={refusal} /> : null}
        {leaving.busy ? <Banner tone="info" message="Leaving this trip..." /> : null}
        {leaveProblem && leaveProblem.user === userId ? (
          <Banner tone="error" message={leaveProblem.message} />
        ) : null}
      </>
    );
    body = (
      <>
        {/* Wide screens: the notices and every section in a tab row, in the usual centred column
            whatever the section. Phones: the trip's floating bar (below). */}
        {isWide ? (
          <View style={styles.top}>
            {notices}
            <UnderlineTabs
              label="Trip sections"
              testID="trip-tabs"
              options={SECTIONS.map((entry) => ({
                ...entry,
                id: tabId(entry.value),
                // Only a section that has been opened has a panel to point at.
                panelId: visited[entry.value] ? panelId(entry.value) : undefined,
              }))}
              value={section}
              onChange={openSection}
            />
          </View>
        ) : (
          notices
        )}
        {visited.overview ? (
          <Animated.View
            {...panelProps('overview')}
            style={
              section === 'overview'
                ? [styles.section, styles.contained, entrance('overview')]
                : styles.hidden
            }
          >
            <TripOverview
              trip={trip}
              isOwner={isOwner}
              busy={busy || transferring}
              editHref={editHref(trip.id)}
              onSection={openSection}
            />
          </Animated.View>
        ) : null}
        {visited.itinerary ? (
          <Animated.View
            {...panelProps('itinerary')}
            style={
              section === 'itinerary' // Only beside a map has the itinerary a use for the whole width.
                ? [styles.section, !mapSupported && styles.contained, entrance('itinerary')]
                : styles.hidden
            }
          >
            <ItinerarySection
              tripId={trip.id}
              startDate={trip.startDate}
              endDate={trip.endDate}
              active={focused && !quiet && section === 'itinerary'}
              disabled={busy}
              onMapOnly={setItineraryMapOnly}
            />
          </Animated.View>
        ) : null}
        {visited.bookings ? (
          <Animated.View
            {...panelProps('bookings')}
            style={
              section === 'bookings'
                ? [styles.section, styles.contained, entrance('bookings')]
                : styles.hidden
            }
          >
            <BookingsSection
              tripId={trip.id}
              active={focused && !quiet && section === 'bookings'}
              disabled={busy}
            />
          </Animated.View>
        ) : null}
        {visited.expenses ? (
          <Animated.View
            {...panelProps('expenses')}
            style={
              section === 'expenses'
                ? [styles.section, styles.contained, entrance('expenses')]
                : styles.hidden
            }
          >
            <ExpensesSection
              tripId={trip.id}
              tab={tab}
              onTab={openTab}
              active={focused && !quiet && section === 'expenses'}
              disabled={busy}
            />
          </Animated.View>
        ) : null}
        {visited.checklists ? (
          <Animated.View
            {...panelProps('checklists')}
            style={
              section === 'checklists'
                ? [styles.section, styles.contained, entrance('checklists')]
                : styles.hidden
            }
          >
            <ChecklistsSection
              tripId={trip.id}
              active={focused && !quiet && section === 'checklists'}
              disabled={busy}
            />
          </Animated.View>
        ) : null}
        {visited.members ? (
          <Animated.View
            {...panelProps('members')}
            style={
              section === 'members'
                ? [styles.section, styles.contained, entrance('members')]
                : styles.hidden
            }
          >
            <MembersSection
              tripId={trip.id}
              isOwner={isOwner}
              active={focused && !quiet && section === 'members'}
              collaboration={collaboration}
            />
          </Animated.View>
        ) : null}
      </>
    );
  }

  // Phones: the trip's own bar, while the trip is shown or on its way (a trip that cannot be shown
  // offers its way back in the page instead).
  const showNav = !isWide && !result.unavailable && (result.isLoading || trip !== null);

  return (
    <View style={styles.root}>
      <View ref={pageRef} style={styles.root}>
        <Screen
          dense
          compactHeader
          // The trip and the section being looked at, through the same queries as the live updates.
          onRefresh={onRefresh}
          // The header, the notices and the tabs stay in the usual centred column whatever the
          // section; each section is centred in it too, but the itinerary beside its map, which
          // takes the whole (wider) page.
          width="workspace"
          stableScrollbar
          leading={<BackToTrips disabled={busy} />}
          title={trip ? trip.name : 'Trip details'}
          subtitle={trip ? `${trip.destinationCity}, ${trip.country}` : undefined}
          action={
            inlineLive && trip ? (
              <View style={styles.headerActions}>
                <LiveNotice inline />
                {actions}
              </View>
            ) : (
              actions
            )
          }
        >
          {body}
        </Screen>
      </View>
      {showNav ? (
        <TripNav
          section={section}
          onSection={openSection}
          pageRef={pageRef}
          // The itinerary's map alone on a phone: it gets the screen, down to its credits.
          concealed={section === 'itinerary' && itineraryMapOnly}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
  root: { flex: 1 },
  backLink: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    cursor: 'pointer',
  },
  backDisabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  backFocused: focusRing,
  // The same gap as the page's own, so wrapping a section changes nothing in how it looks.
  section: { gap: spacing.xl },
  // The notices and the tabs: the page's own gap between them.
  top: { gap: spacing.md },
  // The usual column, centred in the wider page.
  contained: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, alignSelf: 'center' },
  hidden: { display: 'none' },
});
