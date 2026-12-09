import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { ActivityDto } from '@/api/activities';
import type { InsightDto, InsightsDto } from '@/api/insights';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useBookings } from '@/features/bookings/useBookings';
import { formatShortDate } from '@/features/trips/format';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import {
  countsOf,
  describeInsight,
  groupInsights,
  insightSummary,
  insightTotals,
  severityCount,
  type InsightContext,
} from './insightText';
import type { InsightsResult } from './useInsights';

/** How many of a group are listed before "Show all". */
const GROUP_PREVIEW = 5;

const SEVERITY = {
  WARNING: { word: 'Warning', icon: 'warning-outline', color: 'warning' },
  INFO: { word: 'Suggestion', icon: 'information-circle-outline', color: 'muted' },
} as const;

type Props = {
  tripId: string;
  result: InsightsResult;
  activities: readonly ActivityDto[];
  /** The day looked at. */
  selected: string | null;
  days: readonly string[];
  /** Pairs a travel row on screen already warns about (`pairOf`). */
  shownOverlaps: ReadonlySet<string>;
  /** The itinerary is being looked at: only then are the bookings read. */
  active: boolean;
  onOpenActivity: (activityId: string) => void;
  onSelectDay: (date: string) => void;
};

/** A key for an insight: the server sends at most one per code and subject. */
const keyOf = (i: InsightDto) =>
  [i.code, i.date ?? '', ...i.activityIds, ...i.bookingIds].join('|');

/**
 * What is worth a look in the trip, as one row of the itinerary's toolbar: a short summary that opens
 * the details below the row. `leading` and `trailing` share the row (the List/Map switch, the trip's
 * count and reload), so the summary takes no row of its own where there is room.
 *
 * The row is there from the start and keeps its height whatever the answer (checking, unavailable,
 * nothing to say, or the counts): the itinerary never waits for it, and nothing moves when it comes.
 */
export function InsightsPanel({
  leading,
  trailing,
  hidden = false,
  ...props
}: Props & {
  leading?: ReactNode;
  trailing?: ReactNode;
  /** The summary and details are not shown (the map alone is on screen); the rest of the row is. */
  hidden?: boolean;
}) {
  const { result, selected, days, shownOverlaps } = props;
  const [open, setOpen] = useState(false);
  const data = result.failed ? null : result.data;
  const groups = data ? groupInsights(data.insights, selected, days, shownOverlaps) : null;
  const any = groups !== null && groups.day.length + groups.trip.length + groups.others.length > 0;
  const shown = open && any && !hidden;

  // Nothing else on the row: no row at all.
  if (hidden && !leading && !trailing) return null;
  let summary: ReactNode;
  if (hidden) summary = <View style={styles.grow} />;
  else if (result.failed) summary = <Unavailable result={result} />;
  else if (!data || !groups) {
    summary = (
      <Text variant="caption" color="muted" style={styles.grow}>
        Checking for insights…
      </Text>
    );
  } else if (!any) {
    summary = (
      <Text variant="caption" color="muted" style={styles.grow}>
        No warnings or suggestions
      </Text>
    );
  } else {
    const totals = insightTotals(groups);
    const warns = totals.warnings > 0;
    const shownOf = data.truncated ? `Showing ${data.insights.length} of ${data.total}` : '';
    summary = (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Insights. ${insightSummary(groups)}${shownOf ? `. ${shownOf}` : ''}`}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.trigger, pressed && styles.pressed]}
      >
        <Icon
          name={warns ? 'warning-outline' : 'information-circle-outline'}
          size={20}
          color={warns ? colors.warning : colors.muted}
        />
        <Text variant="caption" color="muted" style={styles.grow}>
          <Text variant="label">Insights</Text>
          {' · '}
          {warns ? (
            <Text variant="caption" color="warning" style={styles.word}>
              {severityCount(totals.warnings, 0)}
            </Text>
          ) : null}
          {warns && totals.suggestions > 0 ? ' · ' : ''}
          {totals.suggestions > 0 ? severityCount(0, totals.suggestions) : ''}
          {shownOf ? ` · ${shownOf}` : ''}
        </Text>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.primary} />
      </Pressable>
    );
  }

  return (
    <View style={styles.panel}>
      <View testID="insights-row" style={styles.row}>
        {leading}
        {summary}
        {trailing}
      </View>
      {shown && data && groups ? <Details {...props} data={data} /> : null}
    </View>
  );
}

function Unavailable({ result }: { result: InsightsResult }) {
  return (
    <View style={[styles.unavailable, styles.grow]}>
      <Text variant="caption" color="muted" style={styles.grow}>
        Insights are unavailable right now.
      </Text>
      <Button
        label="Retry"
        accessibilityLabel="Retry insights"
        variant="ghost"
        loading={result.isFetching}
        onPress={result.refetch}
      />
    </View>
  );
}

/** The insights themselves, once the summary is opened. */
function Details({
  tripId,
  result,
  data,
  activities,
  selected,
  days,
  shownOverlaps,
  active,
  onOpenActivity,
  onSelectDay,
}: Props & { data: InsightsDto }) {
  const groups = groupInsights(data.insights, selected, days, shownOverlaps);
  const namesBookings = data.insights.some((i) => i.bookingIds.length > 0);
  // Only to name them; read once the details are open.
  const bookings = useBookings(tripId, { enabled: active && namesBookings });
  const context: InsightContext = {
    activities: new Map(activities.map((a) => [a.id, a])),
    bookings: bookings.bookings ? new Map(bookings.bookings.map((b) => [b.id, b])) : undefined,
  };

  return (
    <View style={styles.body}>
      {result.refreshFailed ? (
        <View style={styles.unavailable}>
          <Text variant="caption" color="muted" style={styles.grow}>
            Couldn&apos;t refresh. These may be out of date.
          </Text>
          <Button
            label="Retry"
            accessibilityLabel="Retry insights"
            variant="ghost"
            onPress={result.refetch}
          />
        </View>
      ) : null}
      <Group
        key={`day:${selected}`}
        title="This day"
        insights={groups.day}
        context={context}
        onOpenActivity={onOpenActivity}
      />
      <Group
        title="Whole trip"
        insights={groups.trip}
        context={context}
        onOpenActivity={onOpenActivity}
      />
      {groups.others.length > 0 ? (
        <View style={styles.group}>
          <Text variant="caption" color="muted" style={styles.groupTitle}>
            Other days
          </Text>
          <View style={styles.others}>
            {groups.others.map((other) => {
              const date = formatShortDate(other.date) ?? other.date;
              const counts = severityCount(other.warnings, other.suggestions);
              return (
                <Button
                  key={other.date}
                  variant="ghost"
                  label={`${date.replace(/ \d{4}$/, '')} · ${counts}`}
                  accessibilityLabel={`Show ${date}: ${counts}`}
                  onPress={() => onSelectDay(other.date)}
                />
              );
            })}
          </View>
        </View>
      ) : null}
      {data.truncated ? (
        <Text variant="caption" color="muted">
          Showing {data.insights.length} of {data.total} insights. The counts above cover only those
          shown.
        </Text>
      ) : null}
    </View>
  );
}

function Group({
  title,
  insights,
  context,
  onOpenActivity,
}: {
  title: string;
  insights: readonly InsightDto[];
  context: InsightContext;
  onOpenActivity: (activityId: string) => void;
}) {
  const [all, setAll] = useState(false);
  if (insights.length === 0) return null;
  const shown = all ? insights : insights.slice(0, GROUP_PREVIEW);
  return (
    <View style={styles.group}>
      <Text variant="caption" color="muted" style={styles.groupTitle}>
        {`${title} · ${severityCount(countsOf(insights).warnings, countsOf(insights).suggestions)}`}
      </Text>
      <View role="list" aria-label={title} accessibilityLabel={title}>
        {shown.map((insight) => (
          <Item
            key={keyOf(insight)}
            insight={insight}
            context={context}
            onOpenActivity={onOpenActivity}
          />
        ))}
      </View>
      {insights.length > GROUP_PREVIEW ? (
        // Stays once pressed, so the focus has somewhere to be.
        <Button
          label={all ? 'Show fewer' : `Show all ${insights.length}`}
          accessibilityLabel={
            all ? `Show fewer insights: ${title}` : `Show all ${insights.length} insights: ${title}`
          }
          variant="ghost"
          expanded={all}
          onPress={() => setAll(!all)}
        />
      ) : null}
    </View>
  );
}

function Item({
  insight,
  context,
  onOpenActivity,
}: {
  insight: InsightDto;
  context: InsightContext;
  onOpenActivity: (activityId: string) => void;
}) {
  const { title, detail, open } = describeInsight(insight, context);
  const severity = SEVERITY[insight.severity];
  const content = (
    <>
      <View style={styles.itemIcon}>
        <Icon name={severity.icon} size={18} color={colors[severity.color]} />
      </View>
      <View style={styles.grow}>
        <Text variant="label">{title}</Text>
        <Text variant="caption" color="muted">
          {/* The word, not only the colour or the shape, says which it is. */}
          <Text variant="caption" color={severity.color} style={styles.word}>
            {severity.word}
          </Text>
          {` · ${detail}`}
        </Text>
      </View>
    </>
  );
  return (
    <View role="listitem">
      {open ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${severity.word}: ${title}. ${detail} Open activity.`}
          onPress={() => onOpenActivity(open)}
          style={({ pressed }) => [styles.item, styles.link, pressed && styles.pressed]}
        >
          {content}
          <View style={styles.itemIcon}>
            <Icon name="chevron-forward" size={16} color={colors.primary} />
          </View>
        </Pressable>
      ) : (
        <View style={styles.item}>{content}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // No box around the row: it is part of the toolbar. The details, when open, are a box below it.
  panel: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH,
  },
  trigger: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: MIN_TOUCH,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  grow: { flex: 1, minWidth: 0 },
  body: {
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  group: { gap: spacing.xs },
  groupTitle: { fontWeight: '600' },
  item: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  link: { minHeight: MIN_TOUCH, borderRadius: radii.md, cursor: 'pointer' },
  itemIcon: { paddingTop: 1 },
  word: { fontWeight: '600' },
  others: { flexDirection: 'row', flexWrap: 'wrap', marginLeft: -spacing.md },
  unavailable: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
