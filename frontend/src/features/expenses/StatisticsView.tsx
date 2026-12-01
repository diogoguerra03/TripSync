import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ExpenseDto, FinanceSummaryDto } from '@/api/finance';
import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, spacing } from '@/theme';

import { EXPENSE_CATEGORY } from './labels';
import { formatMoney } from './money';
import { ProportionBar } from './ProportionBar';
import { barRatio, percentText, personalCategories, sortCategories, spenders } from './statistics';

type Scope = 'everyone' | 'me';

function Proportion({ part, whole }: { part: number; whole: number }) {
  return (
    <View style={styles.proportion}>
      <View style={styles.bar} aria-hidden>
        <ProportionBar ratio={barRatio(part, whole)} />
      </View>
      <Text variant="caption" color="muted" style={styles.percent}>
        {percentText(part, whole)}
      </Text>
    </View>
  );
}

type Props = {
  summary: FinanceSummaryDto;
  expenses: ExpenseDto[];
  /** The summary and the list are of one state. */
  settled: boolean;
};

/**
 * Where the money goes: spending by category, for the group or the viewer's allocated shares, and
 * how it is allocated between people. Neither what was paid nor what is owed, and recorded payments
 * are no part of it.
 */
export function StatisticsView({ summary, expenses, settled }: Props) {
  const [scope, setScope] = useState<Scope>('everyone');
  const money = (minor: number) => formatMoney(minor, summary.currency, summary.minorUnitDigits);
  const total = summary.totalSpentMinor;

  if (total === 0) {
    return (
      <Card padding="default">
        <EmptyState
          compact
          title="No spending yet"
          description="Add an expense to see where the money goes."
        />
      </Card>
    );
  }

  const mine = scope === 'me';
  const categories = !mine
    ? sortCategories(summary.categories)
    : settled
      ? personalCategories(summary, expenses)
      : null;
  const whole = mine ? summary.me.shareMinor : total;

  return (
    <View style={styles.view}>
      <Card padding="default" style={styles.primary}>
        <Text variant="heading" accessibilityRole="header" aria-level={3}>
          Spending by category
        </Text>
        <ChipGroup
          label="Spending of"
          kind="segmented"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'everyone', label: 'Everyone' },
            { value: 'me', label: 'My share' },
          ]}
        />
        {categories === null ? (
          <Text color="muted">
            Your share by category can’t be shown while these figures disagree.
          </Text>
        ) : categories.length === 0 ? (
          <Text color="muted">None of the spending is allocated to you.</Text>
        ) : (
          <>
            <Text variant="caption" color="muted">
              {mine
                ? `Your share of the expenses: ${money(whole)}, whoever paid.`
                : `Everything the group spent: ${money(whole)}.`}
            </Text>
            <View role="list" aria-label="Spending by category">
              {categories.map(({ category, amountMinor }, index) => (
                <View
                  key={category}
                  role="listitem"
                  style={[styles.row, index > 0 && styles.divided]}
                >
                  <View style={styles.line}>
                    <View style={styles.name}>
                      <View aria-hidden>
                        <Icon
                          name={EXPENSE_CATEGORY[category].icon}
                          size={18}
                          color={colors.primary}
                        />
                      </View>
                      <Text variant="label" style={styles.shrink}>
                        {EXPENSE_CATEGORY[category].label}
                      </Text>
                    </View>
                    <Text variant="label">{money(amountMinor)}</Text>
                  </View>
                  <Proportion part={amountMinor} whole={whole} />
                </View>
              ))}
            </View>
          </>
        )}
      </Card>
      <Card padding="default" style={styles.secondary}>
        <Text variant="heading" accessibilityRole="header" aria-level={3}>
          Spending by participant
        </Text>
        <Text variant="caption" color="muted">
          Each person’s allocated share of the expenses, not what they paid or still owe.
        </Text>
        <View role="list" aria-label="Spending by participant">
          {spenders(summary.participants).map((person, index) => {
            const you = person.userId !== null && person.userId === summary.me.userId;
            return (
              <View
                key={person.participantId ?? person.userId ?? index}
                role="listitem"
                style={[styles.row, index > 0 && styles.divided]}
              >
                <View style={styles.line}>
                  <View style={styles.person}>
                    <Text variant="label" numberOfLines={2}>
                      {you ? `${person.displayName} (you)` : person.displayName}
                    </Text>
                    {person.currentMember ? null : <Badge label="Former member" tone="neutral" />}
                  </View>
                  <Text variant="label">{money(person.shareMinor)}</Text>
                </View>
                <Proportion part={person.shareMinor} whole={total} />
              </View>
            );
          })}
        </View>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  // Side by side where both have room, one above the other otherwise.
  view: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.md },
  primary: { flexGrow: 3, flexShrink: 1, flexBasis: 360, minWidth: 0, gap: spacing.sm },
  secondary: { flexGrow: 2, flexShrink: 1, flexBasis: 300, minWidth: 0, gap: spacing.sm },
  row: { gap: spacing.xs, paddingVertical: spacing.sm },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  name: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  shrink: { flexShrink: 1, minWidth: 0 },
  person: { flexGrow: 1, flexShrink: 1, flexBasis: 140, gap: 2, alignItems: 'flex-start' },
  proportion: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  bar: { flex: 1 },
  percent: { minWidth: 48, textAlign: 'right' },
});
