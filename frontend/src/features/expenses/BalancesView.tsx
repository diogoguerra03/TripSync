import { StyleSheet, View } from 'react-native';

import type { FinancePersonDto, FinanceSummaryDto } from '@/api/finance';
import { Badge } from '@/components/Badge';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, spacing } from '@/theme';

import { balanceText, namesOf } from './labels';
import { formatMoney } from './money';

/**
 * Everybody's figures as the server worked them out, and the payments it suggests. Nothing here is
 * recorded or paid, and the suggestions are not claimed to be the fewest possible.
 */
export function BalancesView({ summary, wide }: { summary: FinanceSummaryDto; wide: boolean }) {
  const { currency, minorUnitDigits: digits } = summary;
  const money = (minor: number) => formatMoney(minor, currency, digits);
  const names = namesOf(summary.participants, summary.me.participantId);

  const row = (person: FinancePersonDto, index: number) => {
    const you = person.userId !== null && person.userId === summary.me.userId;
    const balance = person.balanceMinor;
    return (
      <View
        key={person.participantId ?? person.userId ?? index}
        role="listitem"
        style={[styles.person, index > 0 && styles.divided]}
      >
        <View style={styles.name}>
          <Text variant="label" numberOfLines={2}>
            {you ? `${person.displayName} (you)` : person.displayName}
          </Text>
          {person.currentMember ? null : <Badge label="Former member" tone="neutral" />}
          <Text variant="caption" color="muted">
            {`Paid ${money(person.paidMinor)} · Share ${money(person.shareMinor)}`}
          </Text>
        </View>
        <View style={styles.amount}>
          <Icon
            name={
              balance > 0
                ? 'arrow-down-circle-outline'
                : balance < 0
                  ? 'arrow-up-circle-outline'
                  : 'checkmark-circle-outline'
            }
            size={18}
            color={balance < 0 ? colors.accentStrong : colors.primary}
          />
          <Text variant="label" color={balance < 0 ? 'accentStrong' : 'text'}>
            {balanceText(balance, currency, digits, 'they')}
          </Text>
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.view, wide && styles.wide]}>
      <Card padding="default" style={wide && styles.column}>
        <Text variant="heading" accessibilityRole="header" aria-level={3}>
          Balances
        </Text>
        <View role="list" aria-label="Balances">
          {summary.participants.map(row)}
        </View>
      </Card>
      <Card padding="default" style={[styles.suggestions, wide && styles.column]}>
        <Text variant="heading" accessibilityRole="header" aria-level={3}>
          Suggested payments
        </Text>
        <Text variant="caption" color="muted">
          One simple way the group could settle up. Nothing has been paid or recorded.
        </Text>
        {summary.suggestedTransfers.length === 0 ? (
          <Text color="muted">Everyone is settled up.</Text>
        ) : (
          <View role="list" aria-label="Suggested payments">
            {summary.suggestedTransfers.map((transfer, index) => (
              <View
                key={`${transfer.fromParticipantId}:${transfer.toParticipantId}`}
                role="listitem"
                style={[styles.person, index > 0 && styles.divided]}
              >
                <Text style={styles.name}>
                  {`${names(transfer.fromParticipantId)} pays ${names(transfer.toParticipantId)}`}
                </Text>
                <Text variant="label">{money(transfer.amountMinor)}</Text>
              </View>
            ))}
          </View>
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  view: { gap: spacing.md },
  wide: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { flex: 1, minWidth: 0 },
  suggestions: { gap: spacing.sm },
  person: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 140, gap: 2, alignItems: 'flex-start' },
  amount: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
});
