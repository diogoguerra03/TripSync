import { router, useLocalSearchParams } from 'expo-router';
import { useId, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ActivityDto, ActivityStatus } from '@/api/activities';
import { ApiError } from '@/api/client';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { IconButton } from '@/components/IconButton';
import { LoadError } from '@/components/LoadError';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { PlaceAttribution, savedCredits } from '@/features/places/PlaceAttribution';
import { formatIsoParts, parseIsoParts, todayParts } from '@/features/trips/dates';
import { formatShortDate } from '@/features/trips/format';
import { spacing } from '@/theme';

import { ActivityCard, type ActivityMenu } from './ActivityCard';
import { DayPicker, dayTabId } from './DayPicker';
import { countOf, dayOf, groupActivities, manualGroup, tripDays } from './grouping';
import { editActivityHref, newActivityHref } from './hrefs';
import { countLabel } from './labels';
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
import { useActivities } from './useActivities';
import { useActivityWrites } from './useActivityWrites';
import { mapActivityFieldErrors } from './validation';

type ItinerarySectionProps = {
  tripId: string;
  startDate: string;
  endDate: string;
  /** The section is the one being looked at: only then is the server asked. */
  active: boolean;
  /** The trip itself is busy (being deleted or left). */
  disabled: boolean;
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
}: ItinerarySectionProps) {
  const userId = useAuth().user?.id ?? null;
  const toast = useToast();
  const { confirm } = useAlert();
  const params = useLocalSearchParams<{ day?: string }>();
  const result = useActivities(tripId, { enabled: active });
  const writes = useActivityWrites(tripId);
  const [notice, setNotice] = useState<Notice | null>(null);
  const dayPanel = useId();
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

  /** One step up or down within its group: the whole group is sent in its new order. */
  async function move(activity: ActivityDto, group: ActivityDto[], step: -1 | 1) {
    const ids = group.map((a) => a.id);
    const from = ids.indexOf(activity.id);
    const to = from + step;
    if (sendingOrder.current === userId || from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    sendingOrder.current = userId;
    setNotice(null);
    setPicking(null);
    setMoved({ user: userId, id: activity.id });
    try {
      const outcome = await writes.reorder(activity.date, ids);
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
    }
  }

  const add = (date: string | null) => router.push(newActivityHref(tripId, date, selected));

  if (result.unavailable) {
    return (
      <EmptyState
        loading
        title="Checking your access to this trip"
        action={<Button label="Try again" variant="secondary" onPress={result.refetch} />}
      />
    );
  }
  if (result.failed) {
    return (
      <LoadError
        title="Could not load the itinerary"
        description="Check your connection and try again."
        onRetry={result.refetch}
      />
    );
  }
  if (!result.activities) return <EmptyState loading title="Loading itinerary" />;

  const itinerary = groupActivities(result.activities, startDate, endDate);
  const day = selected ? dayOf(itinerary, selected) : null;
  const outsideCount = itinerary.outside.reduce((sum, d) => sum + countOf(d), 0);

  const firstDay = parseIsoParts(startDate);
  const lastDay = parseIsoParts(endDate);
  /** Manual order for one activity: nothing at the end of its group, or while one of it saves. */
  const steps = (activity: ActivityDto) => {
    const group = manualGroup(itinerary, activity);
    if (!group || group.some((a) => writes.busy.has(a.id))) return {};
    const index = group.findIndex((a) => a.id === activity.id);
    return {
      onMoveUp: index > 0 ? () => void move(activity, group, -1) : undefined,
      onMoveDown:
        index >= 0 && index < group.length - 1 ? () => void move(activity, group, 1) : undefined,
    };
  };

  const card = (activity: ActivityDto, showDate = false) => (
    <ActivityCard
      key={activity.id}
      activity={activity}
      showDate={showDate}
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
      onEdit={(a) => router.push(editActivityHref(tripId, a.id, selected))}
      onDelete={(a) => void remove(a)}
      onRemovedWithFocus={keepFocus}
      menu={menu?.id === activity.id ? menu.which : null}
      onMenu={(which) =>
        setMenu((open) => {
          if (which) return { id: activity.id, which };
          // A late close from a card never takes down another card's menu.
          return open?.id === activity.id ? null : open;
        })
      }
    />
  );
  const list = (label: string, items: ActivityDto[], showDate = false) => (
    <View role="list" aria-label={label} accessibilityLabel={label} style={styles.list}>
      {items.map((a) => card(a, showDate))}
    </View>
  );
  /** A section's title and count, with its one action beside it (below it when too narrow). */
  const heading = (title: string, count: number, action?: ReactNode) => (
    <SectionHeader title={title} detail={countLabel(count)} action={action} />
  );

  const pinned = result.activities.flatMap((a) => (a.place ? [a.place.attribution] : []));

  return (
    <View style={styles.section}>
      <View style={styles.toolbar}>
        <Text color="muted">{countLabel(result.activities.length)} in this trip</Text>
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

      {day && selected ? (
        <>
          <DayPicker
            panelId={dayPanel}
            days={days}
            selected={selected}
            countFor={(date) => countOf(dayOf(itinerary, date))}
            onSelect={(date) => router.setParams({ day: date })}
          />
          <Card
            padding="dense"
            style={styles.panel}
            role="tabpanel"
            id={dayPanel}
            aria-labelledby={dayTabId(dayPanel, selected)}
          >
            {heading(
              `Day ${days.indexOf(selected) + 1} · ${formatShortDate(selected) ?? selected}`,
              countOf(day),
              <Button
                label="Add activity"
                accessibilityLabel="Add activity to this day"
                onPress={() => add(selected)}
                disabled={disabled}
              />,
            )}
            {countOf(day) === 0 ? (
              <EmptyState compact title="Nothing planned for this day yet." />
            ) : null}
            {day.timed.length > 0 ? list('Timed activities', day.timed) : null}
            {day.untimed.length > 0 ? (
              <>
                <Text variant="label" color="muted">
                  No set time
                </Text>
                {list('Activities without a time', day.untimed)}
              </>
            ) : null}
          </Card>
        </>
      ) : null}

      <Card padding="dense" style={styles.panel}>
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
          list('Unscheduled activities', itinerary.unscheduled)
        )}
      </Card>

      {outsideCount > 0 ? (
        <Card padding="dense" style={styles.panel}>
          {heading('Outside trip dates', outsideCount)}
          <Text color="muted">
            The trip dates changed. Use Move to day to bring these back into the trip.
          </Text>
          {list(
            'Activities outside the trip dates',
            itinerary.outside.flatMap((d) => [...d.timed, ...d.untimed]),
            true,
          )}
        </Card>
      ) : null}

      {/* Names and pins that came from a place search must be credited where they are shown. */}
      {pinned.length > 0 ? (
        <PlaceAttribution label="Location data:" credits={savedCredits(pinned)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.lg },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  panel: { gap: spacing.md },
  list: { gap: spacing.sm },
});
