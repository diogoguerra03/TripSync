import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ActivityDto, ActivityStatus } from '@/api/activities';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { IconButton } from '@/components/IconButton';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { formatIsoParts, todayParts } from '@/features/trips/dates';
import { formatShortDate } from '@/features/trips/format';
import { spacing } from '@/theme';

import { ActivityCard, type ActivityMenu } from './ActivityCard';
import { DayPicker } from './DayPicker';
import { countOf, dayOf, groupActivities, tripDays } from './grouping';
import { editActivityHref, newActivityHref } from './hrefs';
import { countLabel } from './labels';
import {
  ALREADY_DELETED_MESSAGE,
  DELETE_UNCERTAIN_MESSAGE,
  describeActivityError,
  STATUS_CONFLICT_MESSAGE,
  STATUS_NOT_RELOADED_MESSAGE,
  STATUS_UNCERTAIN_MESSAGE,
} from './messages';
import { useActivities } from './useActivities';
import { useActivityWrites } from './useActivityWrites';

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
      <EmptyState
        title="Could not load the itinerary"
        description="Check your connection and try again."
        action={<Button label="Try again" variant="secondary" onPress={result.refetch} />}
      />
    );
  }
  if (!result.activities) return <EmptyState loading title="Loading itinerary" />;

  const itinerary = groupActivities(result.activities, startDate, endDate);
  const day = selected ? dayOf(itinerary, selected) : null;
  const outsideCount = itinerary.outside.reduce((sum, d) => sum + countOf(d), 0);

  const card = (activity: ActivityDto, showDate = false) => (
    <ActivityCard
      key={activity.id}
      activity={activity}
      showDate={showDate}
      pending={writes.busy.has(activity.id)}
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
    <View style={styles.headingRow}>
      <View style={styles.heading}>
        <Text variant="heading" accessibilityRole="header" aria-level={2}>
          {title}
        </Text>
        <Text variant="caption" color="muted">
          {countLabel(count)}
        </Text>
      </View>
      {action}
    </View>
  );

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
        <Banner tone="error" message="Showing the saved itinerary. We couldn't refresh it." />
      ) : null}
      {notice && notice.user === userId ? (
        <Banner tone={notice.tone} message={notice.message} />
      ) : null}

      {day && selected ? (
        <>
          <DayPicker
            days={days}
            selected={selected}
            countFor={(date) => countOf(dayOf(itinerary, date))}
            onSelect={(date) => router.setParams({ day: date })}
          />
          <Card style={styles.panel}>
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
              <Text color="muted">Nothing planned for this day yet.</Text>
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

      <Card style={styles.panel}>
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
          <Text color="muted">Ideas without a day yet will appear here.</Text>
        ) : (
          list('Unscheduled activities', itinerary.unscheduled)
        )}
      </Card>

      {outsideCount > 0 ? (
        <Card style={styles.panel}>
          {heading('Outside trip dates', outsideCount)}
          <Text color="muted">
            The trip dates changed. Edit these to move them to a day of the trip.
          </Text>
          {list(
            'Activities outside the trip dates',
            itinerary.outside.flatMap((d) => [...d.timed, ...d.untimed]),
            true,
          )}
        </Card>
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
  panel: { padding: spacing.md, gap: spacing.md },
  headingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  // Wide enough for a day's title before the button wraps under it.
  heading: { flexGrow: 1, flexShrink: 1, flexBasis: 180, gap: 2 },
  list: { gap: spacing.sm },
});
