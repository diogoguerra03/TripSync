import { useState } from 'react';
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
  WARNING: { word: 'Warning', icon: 'warning-outline', color: 'accentStrong' },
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
 * What is worth a look in the trip, in one section that starts closed and takes one row. Nothing at
 * all when there is nothing to say; the itinerary never waits for it.
 */
export function InsightsPanel(props: Props) {
  const { result, selected, days, shownOverlaps } = props;
  const [open, setOpen] = useState(false);
  if (result.failed) return <Unavailable result={result} />;
  if (!result.data) return null;
  const groups = groupInsights(result.data.insights, selected, days, shownOverlaps);
  if (groups.day.length + groups.trip.length + groups.others.length === 0) return null;
  return <Section {...props} data={result.data} open={open} onToggle={() => setOpen(!open)} />;
}

function Unavailable({ result }: { result: InsightsResult }) {
  return (
    <View style={styles.unavailable}>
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

function Section({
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
  open,
  onToggle,
}: Props & { data: InsightsDto; open: boolean; onToggle: () => void }) {
  const groups = groupInsights(data.insights, selected, days, shownOverlaps);
  const namesBookings = data.insights.some((i) => i.bookingIds.length > 0);
  // Only to name them; read once the section is open.
  const bookings = useBookings(tripId, { enabled: active && open && namesBookings });
  const context: InsightContext = {
    activities: new Map(activities.map((a) => [a.id, a])),
    bookings: bookings.bookings ? new Map(bookings.bookings.map((b) => [b.id, b])) : undefined,
  };
  const totals = insightTotals(groups);
  const summary = insightSummary(groups);
  const warns = totals.warnings > 0;
  const shownOf = data.truncated ? `Showing ${data.insights.length} of ${data.total}` : '';

  return (
    <View style={styles.panel}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Insights. ${summary}${shownOf ? `. ${shownOf}` : ''}`}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={onToggle}
        style={({ pressed }) => [styles.header, pressed && styles.pressed]}
      >
        <Icon
          name={warns ? 'warning-outline' : 'information-circle-outline'}
          size={20}
          color={warns ? colors.accentStrong : colors.muted}
        />
        <View style={styles.grow}>
          <Text variant="label">Insights</Text>
          <Text variant="caption" color="muted">
            {totals.warnings > 0 ? (
              <Text variant="caption" color="accentStrong" style={styles.word}>
                {severityCount(totals.warnings, 0)}
              </Text>
            ) : null}
            {totals.warnings > 0 && totals.suggestions > 0 ? ' · ' : ''}
            {totals.suggestions > 0 ? severityCount(0, totals.suggestions) : ''}
          </Text>
          {shownOf ? (
            <Text variant="caption" color="muted">
              {shownOf}
            </Text>
          ) : null}
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.primary} />
      </Pressable>
      {open ? (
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
              Showing {data.insights.length} of {data.total} insights. The counts above cover only
              those shown.
            </Text>
          ) : null}
        </View>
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
  panel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: MIN_TOUCH,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    cursor: 'pointer',
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  grow: { flex: 1, minWidth: 0 },
  body: {
    gap: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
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
