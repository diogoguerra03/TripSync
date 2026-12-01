import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import type { FinanceSummaryDto } from '@/api/finance';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, spacing } from '@/theme';

import { budgetHref } from './hrefs';
import { formatMoney } from './money';
import { ProportionBar } from './ProportionBar';
import { barRatio, percentText } from './statistics';

/**
 * The trip budget inside the expense summary. Without one the owner is offered to set it and
 * nobody else sees anything. The button keeps its place, so that focus can come back to it after
 * the budget was set or removed.
 */
export function BudgetSummary({
  summary,
  tripId,
  disabled,
}: {
  summary: FinanceSummaryDto;
  tripId: string;
  disabled: boolean;
}) {
  const { budgetMinor, canManageSettings, totalSpentMinor, overBudget } = summary;
  if (budgetMinor === null && !canManageSettings) return null;
  const money = (minor: number) => formatMoney(minor, summary.currency, summary.minorUnitDigits);
  const left = summary.budgetRemainingMinor ?? 0;
  const ratio = budgetMinor === null ? 0 : barRatio(totalSpentMinor, budgetMinor);
  const used = budgetMinor === null ? '' : percentText(totalSpentMinor, budgetMinor);
  const status = overBudget
    ? `Over budget by ${money(-left)} · ${used} used`
    : `${used} used · ${money(left)} left`;
  return (
    <View style={styles.budget}>
      <View style={styles.head}>
        <Text variant="label" color={budgetMinor === null ? 'muted' : 'text'} style={styles.grow}>
          {budgetMinor === null ? 'No trip budget' : `Trip budget: ${money(budgetMinor)}`}
        </Text>
        {canManageSettings ? (
          <Button
            label={budgetMinor === null ? 'Set budget' : 'Edit budget'}
            variant="ghost"
            disabled={disabled}
            onPress={() => router.push(budgetHref(tripId))}
          />
        ) : null}
      </View>
      {budgetMinor === null ? null : (
        <>
          <View
            accessible
            role="progressbar"
            aria-label="Budget used"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.floor(ratio * 100)}
            aria-valuetext={status}
          >
            <ProportionBar ratio={ratio} over={overBudget} />
          </View>
          <View style={styles.status}>
            {overBudget ? (
              <Icon name="alert-circle-outline" size={18} color={colors.accentStrong} />
            ) : null}
            <Text
              variant="caption"
              color={overBudget ? 'accentStrong' : 'muted'}
              style={styles.grow}
            >
              {status}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  budget: {
    gap: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  head: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  grow: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
});
