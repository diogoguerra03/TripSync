import { useQueryClient } from '@tanstack/react-query';
import {
  Link,
  router,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  usePreventRemove,
} from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  DELETE_ACCESSIBLE_MESSAGE,
  describeDeleteError,
  DELETE_UNCERTAIN_MESSAGE,
  TRIP_INACCESSIBLE_MESSAGE,
  TRIP_UNAVAILABLE_MESSAGE,
} from '@/api/describeError';
import { Badge } from '@/components/Badge';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { Icon } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { ItinerarySection } from '@/features/itinerary/ItinerarySection';
import { dropItinerary } from '@/features/itinerary/itineraryCache';
import { CollaborationSection } from '@/features/members/CollaborationSection';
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
import { colors, MIN_TOUCH, radii, spacing, useIsReady, useLayout } from '@/theme';

import { getTripStatus } from './dates';
import { formatDateRange, formatDuration, TRIP_STATUS_LABEL } from './format';
import { isTripOwner, mapTripDetails } from './mapTrip';
import type { TripDetails } from './types';
import { useDeleteTrip, type DeleteOutcome } from './useDeleteTrip';
import { useLeaveTrip } from './useLeaveTrip';
import { useTrip } from './useTrip';

const editHref = (id: string) => `/trips/${encodeURIComponent(id)}/edit` as const;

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

/** "My Trips / Trip name": the way back, and where this page sits. */
function Breadcrumb({ name, disabled }: { name?: string; disabled?: boolean }) {
  const [focused, setFocused] = useState(false);
  return (
    <View role="navigation" aria-label="Breadcrumb" style={styles.breadcrumb}>
      <Link href="/" asChild>
        {/* Link's Slot needs a plain style object (no array/function) on its child. */}
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="My Trips"
          accessibilityHint="Goes back to your trips"
          disabled={disabled}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={StyleSheet.flatten([styles.crumbLink, focused && styles.crumbFocused])}
        >
          <Icon name="chevron-back" color={colors.primary} size={18} />
          <Text variant="label" color="primary">
            My Trips
          </Text>
        </Pressable>
      </Link>
      {name ? (
        <>
          <Text color="muted" aria-hidden>
            /
          </Text>
          <Text variant="label" numberOfLines={1} aria-current="page" style={styles.crumbCurrent}>
            {name}
          </Text>
        </>
      ) : null}
    </View>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.fact}>
      <Text variant="caption" color="muted">
        {label}
      </Text>
      {typeof children === 'string' ? <Text variant="label">{children}</Text> : children}
    </View>
  );
}

type Section = 'overview' | 'itinerary';

const SECTIONS: { value: Section; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'itinerary', label: 'Itinerary' },
];

export function TripDetailsScreen() {
  const params = useLocalSearchParams<{ id: string; section?: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const section: Section = params.section === 'itinerary' ? 'itinerary' : 'overview';
  // Everything below belongs to one trip: another id starts from scratch (no leftover state).
  return <TripDetailsPage key={id} id={id} section={section} />;
}

function TripDetailsPage({ id, section }: { id: string; section: Section }) {
  // A section is mounted when first shown and then kept (hidden), so switching does not throw away
  // what it was doing or saying. The hidden one asks the server nothing.
  const [visited, setVisited] = useState<Record<Section, boolean>>({
    overview: section === 'overview',
    itinerary: section === 'itinerary',
  });
  if (!visited[section]) setVisited({ ...visited, [section]: true });
  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const toast = useToast();
  const { confirm } = useAlert();
  const { isWide } = useLayout();
  const isReady = useIsReady();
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
    if (result.unavailable) dropItinerary(queryClient, userId, id);
  }, [result.unavailable, queryClient, userId, id]);
  const del = useDeleteTrip(id);
  const { forget } = del;
  // A refusal (the only outcome kept here): everything uncertain is in `del.status`.
  const [refusal, setRefusal] = useState<string | null>(null);
  const confirming = useRef(false);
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
  // An ownership transfer (run by the members section): editing, deleting and leaving wait for it.
  const [transferring, setTransferring] = useState(false);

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
        toast.success('Trip deleted', { description: trip?.name, id: `trip-deleted:${id}` });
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
    if (!trip || confirming.current || busy) return;
    confirming.current = true;
    setLeaveProblem(null);
    let confirmed = false;
    try {
      confirmed = await confirm({
        variant: 'danger',
        title: LEAVE_CONFIRM_TITLE,
        description: LEAVE_CONFIRM_DESCRIPTION,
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
            toast.success(LEFT_MESSAGE, { description: trip.name, id: `trip-left:${id}` });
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
    if (!trip || confirming.current || busy) return;
    confirming.current = true;
    setRefusal(null);
    let confirmed = false;
    try {
      confirmed = await confirm({
        variant: 'danger',
        title: 'Delete this trip?',
        description: `"${trip.name}" will be permanently deleted. This cannot be undone.`,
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

  let body: ReactNode;
  let name: string | undefined;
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
      <EmptyState
        title="Could not load this trip"
        description="Check your connection and try again."
        action={
          <View style={styles.stack}>
            <Button label="Try again" variant="secondary" onPress={result.refetch} />
            <Button label="Back to My Trips" variant="secondary" onPress={backToList} />
          </View>
        }
      />
    );
  } else {
    name = trip.name;
    const pending = del.status === 'unknown' || del.status === 'accessible';
    body = (
      <>
        {result.isRefreshing ? <Banner tone="info" message="Refreshing this trip..." /> : null}
        {result.refreshFailed ? (
          <View style={styles.stack}>
            <Banner tone="error" message="Showing saved details. We couldn't refresh this trip." />
            <Button label="Retry" variant="secondary" onPress={result.refetch} />
          </View>
        ) : null}
        {del.status === 'deleting' ? <Banner tone="info" message="Deleting this trip..." /> : null}
        {del.status === 'verifying' ? (
          <Banner tone="info" message="Checking whether the trip still exists..." />
        ) : null}
        {del.status === 'unknown' ? (
          <View style={styles.stack}>
            <Banner tone="error" message={DELETE_UNCERTAIN_MESSAGE} />
            <Button label="Check again" variant="secondary" onPress={() => void onCheck()} />
          </View>
        ) : null}
        {del.status === 'accessible' ? (
          <View style={styles.stack}>
            <Banner tone="info" message={DELETE_ACCESSIBLE_MESSAGE} />
            <Button label="Check again" variant="secondary" onPress={() => void onCheck()} />
            <Button label="Keep using this trip" variant="secondary" onPress={del.dismiss} />
          </View>
        ) : null}
        {refusal ? <Banner tone="error" message={refusal} /> : null}
        {leaving.busy ? <Banner tone="info" message="Leaving this trip..." /> : null}
        {leaveProblem && leaveProblem.user === userId ? (
          <Banner tone="error" message={leaveProblem.message} />
        ) : null}
        <ChipGroup
          label="Trip sections"
          kind="tabs"
          options={SECTIONS}
          value={section}
          // Changes this page's address in place: no history entry, so Back leaves the trip.
          onChange={(next) => router.setParams({ section: next })}
        />
        {visited.overview ? (
          <View style={section === 'overview' ? styles.section : styles.hidden}>
            <TripBody
              trip={trip}
              isOwner={isOwner}
              focused={focused && !quiet && section === 'overview'}
              isWide={isWide}
              isReady={isReady}
              busy={busy || transferring}
              onTransferring={setTransferring}
              deleting={del.status === 'deleting'}
              onEdit={() => router.push(editHref(id))}
              onDelete={() => void onDelete()}
              showDelete={!pending}
              leaving={leaving.busy}
              onLeave={() => void onLeave()}
            />
          </View>
        ) : null}
        {visited.itinerary ? (
          <View style={section === 'itinerary' ? styles.section : styles.hidden}>
            <ItinerarySection
              tripId={trip.id}
              startDate={trip.startDate}
              endDate={trip.endDate}
              active={focused && !quiet && section === 'itinerary'}
              disabled={busy}
            />
          </View>
        ) : null}
      </>
    );
  }

  return (
    <Screen
      eyebrow={<Breadcrumb name={name} disabled={busy} />}
      title={trip ? trip.name : 'Trip details'}
      subtitle={trip ? `${trip.destinationCity}, ${trip.country}` : undefined}
    >
      {body}
    </Screen>
  );
}

type TripBodyProps = {
  trip: TripDetails;
  isOwner: boolean;
  focused: boolean;
  isWide: boolean;
  isReady: boolean;
  busy: boolean;
  onTransferring: (running: boolean) => void;
  deleting: boolean;
  showDelete: boolean;
  leaving: boolean;
  onLeave: () => void;
  onEdit: () => void;
  onDelete: () => void;
};

function TripBody({
  trip,
  isOwner,
  focused,
  isWide,
  isReady,
  busy,
  onTransferring,
  deleting,
  showDelete,
  leaving,
  onLeave,
  onEdit,
  onDelete,
}: TripBodyProps) {
  // Same definition as the cards on My Trips (`getTripStatus`); the clock is read after hydration.
  const status = isReady ? getTripStatus(trip.startDate, trip.endDate, new Date()) : null;
  const dates = formatDateRange(trip.startDate, trip.endDate);
  const duration = formatDuration(trip.startDate, trip.endDate);
  const initial = (Array.from(trip.destinationCity.trim())[0] ?? '').toUpperCase();
  const hasDescription = Boolean(trip.description);

  return (
    <>
      <Card>
        <View
          style={[styles.cover, isWide && styles.coverWide, { backgroundColor: trip.coverColor }]}
        >
          <Text variant="display" color="onPrimary" style={styles.initial} aria-hidden>
            {initial}
          </Text>
          {status ? (
            <View style={styles.coverBadge}>
              <Badge
                label={TRIP_STATUS_LABEL[status]}
                tone={status === 'past' ? 'neutral' : 'accent'}
              />
            </View>
          ) : null}
        </View>
        <View style={[styles.heroBody, isWide && styles.heroBodyWide]}>
          <View style={styles.heroText}>
            <Text variant="heading">{dates}</Text>
            {duration ? <Text color="muted">{duration}</Text> : null}
          </View>
          {isOwner ? (
            <View style={isWide ? styles.heroAction : styles.fullWidth}>
              <Button
                label="Edit trip"
                variant="secondary"
                onPress={onEdit}
                disabled={busy}
                accessibilityHint="Opens the edit form"
              />
            </View>
          ) : null}
        </View>
      </Card>

      <View style={[styles.columns, isWide && styles.columnsWide]}>
        <Card style={[styles.panel, isWide && styles.summaryWide]}>
          <Text variant="heading" accessibilityRole="header" aria-level={2}>
            Summary
          </Text>
          <Fact label="Destination">{`${trip.destinationCity}, ${trip.country}`}</Fact>
          <Fact label="Dates">{dates}</Fact>
          {duration ? <Fact label="Duration">{duration}</Fact> : null}
          {status ? <Fact label="Status">{TRIP_STATUS_LABEL[status]}</Fact> : null}
        </Card>
        {hasDescription || isOwner ? (
          <Card style={[styles.panel, isWide && styles.descriptionWide]}>
            <Text variant="heading" accessibilityRole="header" aria-level={2}>
              About this trip
            </Text>
            {hasDescription ? (
              <Text selectable>{trip.description}</Text>
            ) : (
              <View style={styles.emptyDescription}>
                <Text color="muted">No description yet</Text>
                <Link href={editHref(trip.id)} asChild>
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel="Add a description"
                    disabled={busy}
                    style={styles.textLink}
                  >
                    <Text variant="label" color="primary">
                      Add a description
                    </Text>
                  </Pressable>
                </Link>
              </View>
            )}
          </Card>
        ) : null}
      </View>

      <CollaborationSection
        tripId={trip.id}
        isOwner={isOwner}
        focused={focused}
        disabled={busy}
        onTransferring={onTransferring}
      />

      {isOwner ? null : (
        <Card style={styles.danger} accessibilityLabel="Danger zone">
          <Text variant="heading" color="error" accessibilityRole="header" aria-level={2}>
            Leave trip
          </Text>
          <Text color="muted">
            Removes you from this trip. You can only come back with a new invitation.
          </Text>
          <View style={isWide ? styles.dangerActionWide : styles.fullWidth}>
            <Button
              label={LEAVE_LABEL}
              tone="danger"
              onPress={onLeave}
              loading={leaving}
              disabled={busy}
            />
          </View>
        </Card>
      )}

      {isOwner && showDelete ? (
        <Card style={styles.danger} accessibilityLabel="Danger zone">
          <Text variant="heading" color="error" accessibilityRole="header" aria-level={2}>
            Delete trip
          </Text>
          <Text color="muted">
            Permanently deletes this trip and its details. This cannot be undone.
          </Text>
          <View style={isWide ? styles.dangerActionWide : styles.fullWidth}>
            <Button
              label="Delete trip"
              tone="danger"
              onPress={onDelete}
              loading={deleting}
              disabled={busy}
            />
          </View>
        </Card>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  breadcrumb: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: MIN_TOUCH },
  crumbLink: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingRight: spacing.sm,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  crumbFocused: {
    outlineColor: colors.primary,
    outlineWidth: 3,
    outlineStyle: 'solid',
    outlineOffset: 2,
  },
  crumbCurrent: { flexShrink: 1 },
  stack: { gap: spacing.md },
  // The same gap as the page's own, so wrapping a section changes nothing in how it looks.
  section: { gap: spacing.xl },
  hidden: { display: 'none' },
  cover: { height: 112, alignItems: 'center', justifyContent: 'center' },
  coverWide: { height: 160 },
  initial: { opacity: 0.85, fontSize: 64, lineHeight: 72 },
  coverBadge: { position: 'absolute', left: spacing.lg, top: spacing.lg },
  heroBody: { padding: spacing.lg, gap: spacing.md },
  heroBodyWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroText: { flex: 1, gap: spacing.xs },
  heroAction: { minWidth: 140 },
  fullWidth: { width: '100%' },
  columns: { gap: spacing.lg },
  columnsWide: { flexDirection: 'row', alignItems: 'flex-start' },
  panel: { padding: spacing.xl, gap: spacing.md },
  summaryWide: { flex: 2, minWidth: 0 },
  descriptionWide: { flex: 3, minWidth: 0 },
  fact: { gap: 2 },
  emptyDescription: { gap: spacing.xs, alignItems: 'flex-start' },
  textLink: { minHeight: MIN_TOUCH, justifyContent: 'center', cursor: 'pointer' },
  danger: { padding: spacing.xl, gap: spacing.md, borderColor: '#FECACA' },
  dangerActionWide: { alignSelf: 'flex-start', minWidth: 160 },
});
