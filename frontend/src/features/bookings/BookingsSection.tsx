import { router } from 'expo-router';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { StyleSheet, View } from 'react-native';

import {
  BOOKING_CATEGORIES,
  BOOKING_STATUSES,
  MAX_BOOKINGS,
  type BookingStatus,
} from '@/api/bookings';
import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { ToastInternalContext } from '@/components/feedback/toastContext';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { LoadError } from '@/components/LoadError';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { focusNode, restoreFocus } from '@/features/checklists/vanishingFocus';
import { colors, spacing, useLayout } from '@/theme';

import { BookingCard, type BookingActions } from './BookingCard';
import { targets } from './bookingCache';
import { copyText } from './clipboard';
import { openExternal } from './externalLink';
import { editBookingHref, newBookingHref } from './hrefs';
import { CATEGORY_ICON, CATEGORY_LABEL, STATUS_LABEL } from './labels';
import {
  categoryCounts,
  filterBookings,
  groupBookings,
  type CategoryFilter,
  type StatusFilter,
} from './logic';
import {
  DELETE_UNCERTAIN,
  describeBookingError,
  STATUS_UNCERTAIN,
  UNLINK_UNCERTAIN,
} from './messages';
import { useBookings } from './useBookings';
import { useBookingWrites, type Outcome } from './useBookingWrites';

/** The width of the section itself from which the cards are shown in two columns. */
export const TWO_COLUMNS_MIN_WIDTH = 640;

type Props = {
  tripId: string;
  /** The section is the one being looked at: only then is the server asked. */
  active: boolean;
  /** The trip itself is busy (being deleted or left). */
  disabled: boolean;
};

function safely(action: () => unknown) {
  try {
    action();
  } catch {
    // A toast or an announcement is a courtesy.
  }
}

/** The bookings of a trip. Everything typed or chosen here belongs to one account. */
export function BookingsSection(props: Props) {
  const userId = useAuth().user?.id ?? null;
  return <Bookings key={`${userId}:${props.tripId}`} {...props} />;
}

const ACTION_NAMES: (keyof BookingActions)[] = [
  'onEdit',
  'onDelete',
  'onStatus',
  'onUnlinkExpense',
  'onCopy',
  'onOpenLink',
  'onVanish',
];

const NOTHING_BUSY: ReadonlySet<string> = new Set();

const CATEGORY_OPTIONS = (counts: Record<CategoryFilter, number>) => [
  {
    value: 'ALL' as CategoryFilter,
    label: `All (${counts.ALL})`,
    accessibilityLabel: `All categories, ${counts.ALL} bookings`,
  },
  ...BOOKING_CATEGORIES.map((category) => ({
    value: category as CategoryFilter,
    label: `${CATEGORY_LABEL[category]} (${counts[category] ?? 0})`,
    accessibilityLabel: `${CATEGORY_LABEL[category]}, ${counts[category] ?? 0} bookings`,
    icon: CATEGORY_ICON[category],
  })),
];

const STATUS_OPTIONS = [
  { value: 'ALL' as StatusFilter, label: 'All', accessibilityLabel: 'All statuses' },
  ...BOOKING_STATUSES.map((status) => ({
    value: status as StatusFilter,
    label: STATUS_LABEL[status],
  })),
];

function Bookings({ tripId, active, disabled }: Props) {
  const toast = useToast();
  const { isWide } = useLayout();
  const { confirm } = useAlert();
  const say = useContext(ToastInternalContext)?.announce;
  const result = useBookings(tripId, { enabled: active });
  const writes = useBookingWrites(tripId);
  const bookings = result.bookings;
  const [notice, setNotice] = useState<string | null>(null);
  const [category, setCategory] = useState<CategoryFilter>('ALL');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [width, setWidth] = useState(0);
  const [menu, setMenu] = useState<string | null>(null);
  // A menu floats above the page: it closes when the section is not the one looked at, when the
  // trip gets busy, and when what it is about starts saving.
  if (menu !== null && (!active || disabled || writes.busy.has(menu))) setMenu(null);
  // A booking that is no longer there can leave a menu open on nothing.
  if (menu !== null && bookings && !bookings.some((b) => targets.booking(b.id) === menu)) {
    setMenu(null);
  }

  const confirming = useRef(false);
  const refreshButton = useRef<ComponentRef<typeof View>>(null);
  // Web: a dialog gives the focus back to the button that opened it, which is gone when the saved
  // booking moved to another day. Then, and only on the way back from one, Refresh takes it.
  const inDialog = useRef(false);
  useEffect(() => {
    if (!active || !inDialog.current) return;
    inDialog.current = false;
    // After the dialog's own attempts at giving the focus back.
    const timer = setTimeout(() => restoreFocus(refreshButton.current), 400);
    return () => clearTimeout(timer);
  }, [active]);

  const announce = (message: string) => safely(() => say?.('polite', message));

  /** A problem stays on the page, and is also a toast: what was acted on may be far from the top. */
  function problem(title: string, message: string) {
    setNotice(message);
    safely(() => toast.error(title, { description: message, id: `bookings:${tripId}` }));
  }

  /** What every write says when it does not end well. */
  function report<T>(title: string, outcome: Outcome<T>, uncertain: string) {
    if (outcome.kind === 'uncertain') problem(title, uncertain);
    else if (
      outcome.kind === 'failed' ||
      outcome.kind === 'missing' ||
      outcome.kind === 'conflict'
    ) {
      problem(title, describeBookingError(outcome.error));
    }
    // `unavailable` shows the trip as not found; `ignored` has nobody to tell.
  }

  const actionsNow: BookingActions = {
    // Deleted, filtered away or moved to another day: Refresh is always there.
    onVanish: () => focusNode(refreshButton.current),

    onEdit: (booking) => {
      inDialog.current = true;
      router.push(editBookingHref(tripId, booking.id));
    },

    onStatus: async (booking, next: BookingStatus) => {
      setNotice(null);
      const outcome = await writes.update(booking.id, { version: booking.version, status: next });
      if (outcome.kind === 'done') {
        announce(`${booking.title} marked as ${STATUS_LABEL[next].toLowerCase()}`);
        return;
      }
      if (outcome.kind === 'uncertain') {
        const now = outcome.latest?.find((b) => b.id === booking.id);
        if (now?.status === next) return;
      }
      report('Status not changed', outcome, STATUS_UNCERTAIN);
    },

    onUnlinkExpense: async (booking) => {
      setNotice(null);
      const outcome = await writes.update(booking.id, {
        version: booking.version,
        expenseId: null,
      });
      if (outcome.kind === 'done') {
        announce(`The deleted expense was unlinked from ${booking.title}`);
        return;
      }
      if (outcome.kind === 'uncertain') {
        const now = outcome.latest?.find((b) => b.id === booking.id);
        if (now && !now.expenseDeleted && !now.expense) return;
      }
      report('Expense not unlinked', outcome, UNLINK_UNCERTAIN);
    },

    onDelete: async (booking) => {
      if (confirming.current) return;
      confirming.current = true;
      let yes = false;
      try {
        yes = await confirm({
          variant: 'danger',
          title: 'Delete this booking?',
          description: `"${booking.title}" will be deleted for everyone on this trip.`,
          confirmLabel: 'Delete booking',
          cancelLabel: 'Keep booking',
          defaultFocus: 'cancel',
        });
      } finally {
        confirming.current = false;
      }
      if (!yes) return;
      setNotice(null);
      const outcome = await writes.remove(booking.id);
      if (outcome.kind === 'done' || outcome.kind === 'missing') {
        safely(() => toast.success('Booking deleted', { description: booking.title }));
        return;
      }
      if (outcome.kind === 'uncertain' && outcome.latest) {
        if (!outcome.latest.some((b) => b.id === booking.id)) return;
      }
      report('Booking not deleted', outcome, DELETE_UNCERTAIN);
    },

    onCopy: async (booking) => {
      if (!booking.confirmationRef) return;
      const copied = await copyText(booking.confirmationRef);
      safely(() =>
        copied
          ? toast.success('Confirmation reference copied', { description: booking.title })
          : toast.error('Could not copy', { description: 'Select the reference and copy it.' }),
      );
    },

    onOpenLink: (booking) => {
      if (!openExternal(booking.url)) {
        problem('Link not opened', 'That link is not a valid https address.');
      }
    },
  };
  // The cards are memoised: they get functions that never change and always run the latest ones.
  const latest = useRef(actionsNow);
  useLayoutEffect(() => {
    latest.current = actionsNow;
  });
  const actions = useMemo(() => {
    const stable: Record<string, unknown> = {};
    for (const key of ACTION_NAMES) {
      stable[key] = (...args: unknown[]) =>
        (latest.current[key] as (...a: unknown[]) => unknown)(...args);
    }
    return stable as BookingActions;
  }, []);

  if (result.unavailable) {
    return <EmptyState title="Trip not found" description={TRIP_UNAVAILABLE_MESSAGE} />;
  }
  if (!bookings) {
    return result.failed ? (
      <LoadError
        title="Could not load the bookings"
        description="Check your connection and try again."
        onRetry={result.refetch}
      />
    ) : (
      <EmptyState loading title="Loading bookings" />
    );
  }

  const shown = filterBookings(bookings, category, status);
  const groups = groupBookings(shown);
  const counts = categoryCounts(bookings, status);
  const columns = width >= TWO_COLUMNS_MIN_WIDTH ? 2 : 1;
  const cardWidth = columns === 2 ? (width - spacing.md) / 2 : undefined;
  const full = bookings.length >= MAX_BOOKINGS;
  const add = () => {
    inDialog.current = true;
    router.push(newBookingHref(tripId));
  };
  /** Reads again; what an earlier action said is old news then. */
  function refresh() {
    setNotice(null);
    result.refetch();
  }

  return (
    <View style={styles.section} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <SectionHeader
        title="Bookings"
        detail={
          bookings.length > 0
            ? `${bookings.length} ${bookings.length === 1 ? 'booking' : 'bookings'}`
            : null
        }
        action={
          <View style={styles.headerActions}>
            <IconButton
              ref={refreshButton}
              icon="refresh"
              label="Refresh bookings"
              loading={result.isRefreshing}
              disabled={disabled}
              onPress={refresh}
            />
            {/* With nothing yet, the empty state below holds the one way to add. */}
            {bookings.length > 0 ? (
              <Button
                label="New booking"
                variant={isWide ? 'primary' : 'secondary'}
                disabled={disabled || full}
                onPress={add}
              />
            ) : null}
          </View>
        }
      />
      {result.refreshFailed ? (
        <Banner
          tone="error"
          message="Showing saved bookings. We couldn't refresh them."
          action={<Button label="Try again" variant="secondary" onPress={refresh} />}
        />
      ) : null}
      {full ? (
        <Banner tone="info" message="This trip has reached its limit of 200 bookings." />
      ) : null}
      {notice ? <Banner tone="error" message={notice} /> : null}

      {bookings.length === 0 ? (
        <EmptyState
          title="No bookings yet"
          description="Keep flights, stays, trains and reservations in one place, shared with everyone on the trip."
          icon={<Icon name="ticket-outline" color={colors.primary} size={32} />}
          action={<Button label="Add your first booking" disabled={disabled} onPress={add} />}
        />
      ) : (
        <>
          {/* On a phone the filters take two rows: the chips themselves say what they are. */}
          <View style={isWide ? styles.filters : styles.filtersCompact}>
            <View style={styles.filter}>
              {isWide ? <Text variant="label">Category</Text> : null}
              <ChipGroup
                label="Filter by category"
                kind="choice"
                options={CATEGORY_OPTIONS(counts)}
                value={category}
                onChange={setCategory}
                scroll={!isWide}
              />
            </View>
            <View style={styles.filter}>
              {isWide ? <Text variant="label">Status</Text> : null}
              <ChipGroup
                label="Filter by status"
                kind={isWide ? 'choice' : 'segmented'}
                fill={!isWide}
                options={STATUS_OPTIONS}
                value={status}
                onChange={setStatus}
              />
            </View>
          </View>
          {shown.length === 0 ? (
            <EmptyState
              title="No bookings match these filters"
              description="Try another category or status."
              icon={<Icon name="funnel-outline" color={colors.primary} size={32} />}
              action={
                <Button
                  label="Clear filters"
                  variant="secondary"
                  onPress={() => {
                    setCategory('ALL');
                    setStatus('ALL');
                  }}
                />
              }
            />
          ) : (
            groups.map((group) => (
              <View
                key={group.key ?? 'none'}
                style={styles.group}
                role="group"
                aria-label={
                  group.key === null ? 'Bookings with no date' : `Bookings on ${group.label}`
                }
              >
                <Text variant="heading" accessibilityRole="header" aria-level={3}>
                  {group.label}
                </Text>
                <View style={styles.grid}>
                  {group.bookings.map((booking) => (
                    <View
                      key={booking.id}
                      style={cardWidth === undefined ? styles.full : { width: cardWidth }}
                    >
                      <BookingCard
                        {...actions}
                        booking={booking}
                        menu={menu === targets.booking(booking.id) ? menu : null}
                        onMenu={setMenu}
                        writing={
                          writes.busy.has(targets.booking(booking.id)) ? writes.busy : NOTHING_BUSY
                        }
                        disabled={disabled}
                      />
                    </View>
                  ))}
                </View>
              </View>
            ))
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  filters: { gap: spacing.md },
  filtersCompact: { gap: spacing.xs },
  filter: { gap: spacing.sm },
  group: { gap: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.md },
  full: { width: '100%' },
});
