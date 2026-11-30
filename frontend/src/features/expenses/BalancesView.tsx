import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import type { FinancePersonDto, FinanceSummaryDto, SettlementDto } from '@/api/finance';
import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MenuList } from '@/components/MenuList';
import { Text } from '@/components/Text';
import { formatShortDate } from '@/features/trips/format';
import { colors, focusRing, MIN_TOUCH, spacing } from '@/theme';

import { newPaymentHref, paymentHref } from './hrefs';
import { balanceText, namesOf, type Names } from './labels';
import { formatMoney } from './money';
import { mayRecord } from './payment';

function PaymentRow({
  payment,
  names,
  money,
  menuOpen,
  onMenu,
  busy,
  onOpen,
  onDelete,
}: {
  payment: SettlementDto;
  names: Names;
  money: (minor: number) => string;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  busy: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const who = `${names(payment.fromParticipantId)} paid ${names(payment.toParticipantId)}`;
  const date = formatShortDate(payment.date) ?? payment.date;
  const amount = money(payment.amountMinor);
  const actions = `Actions for payment of ${amount}, ${who}, ${date}`;
  return (
    <View role="listitem" style={styles.payment}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${who}, ${amount}, ${date}${payment.note ? ', has a note' : ''}`}
        onPress={onOpen}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={({ pressed }) => [
          styles.paymentMain,
          pressed && styles.pressed,
          focused && Platform.OS !== 'web' && styles.focused,
        ]}
      >
        <View style={styles.name}>
          <Text variant="label" numberOfLines={2}>
            {who}
          </Text>
          <Text variant="caption" color="muted">
            {payment.note ? `${date} · Note` : date}
          </Text>
        </View>
        <Text variant="label">{amount}</Text>
      </Pressable>
      <View style={styles.menu}>
        {payment.canDelete ? (
          <>
            <IconButton
              ref={trigger}
              icon="ellipsis-vertical"
              label={actions}
              expanded={menuOpen}
              loading={busy}
              onPress={() => onMenu(!menuOpen)}
            />
            {menuOpen && !busy ? (
              <MenuList
                label={actions}
                trigger={trigger}
                align="end"
                onClose={() => onMenu(false)}
                options={[
                  {
                    key: 'delete',
                    label: 'Delete payment',
                    icon: 'trash-outline',
                    danger: true,
                    opensSurface: true,
                    onSelect: onDelete,
                  },
                ]}
              />
            ) : null}
          </>
        ) : null}
      </View>
    </View>
  );
}

type Props = {
  tripId: string;
  summary: FinanceSummaryDto;
  settlements: SettlementDto[];
  wide: boolean;
  /** The section is the one being looked at. */
  active: boolean;
  disabled: boolean;
  /** Records being deleted. */
  deleting: readonly string[];
  /** Kept by the section, which stays when this tab is left, so that the outcome is not lost. */
  onDelete: (payment: SettlementDto) => void;
};

/**
 * Everybody's figures as the server worked them out, the payments it suggests and the payments
 * recorded. Nothing is paid from here, and the suggestions are not claimed to be the fewest
 * possible.
 */
export function BalancesView({
  tripId,
  summary,
  settlements,
  wide,
  active,
  disabled,
  deleting,
  onDelete,
}: Props) {
  const { currency, minorUnitDigits: digits } = summary;
  const money = (minor: number) => formatMoney(minor, currency, digits);
  const names = namesOf(summary.participants, summary.me.participantId);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  if (openMenu !== null && !active) setOpenMenu(null);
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
          {person.sentMinor || person.receivedMinor ? (
            <Text variant="caption" color="muted">
              {`Sent ${money(person.sentMinor)} · Received ${money(person.receivedMinor)}`}
            </Text>
          ) : null}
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
    <View style={styles.view}>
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
            One simple way the group could settle up. Nothing is paid from here.
          </Text>
          {summary.suggestedTransfers.length === 0 ? (
            <View style={styles.settled}>
              <Icon name="checkmark-circle-outline" size={20} color={colors.primary} />
              <Text color="muted">Everyone is settled up.</Text>
            </View>
          ) : (
            <View role="list" aria-label="Suggested payments">
              {summary.suggestedTransfers.map((transfer, index) => {
                const { fromParticipantId: from, toParticipantId: to } = transfer;
                const what = `${names(from)} pays ${names(to)}`;
                return (
                  <View
                    key={`${from}:${to}`}
                    role="listitem"
                    style={[styles.person, index > 0 && styles.divided]}
                  >
                    <Text style={styles.name}>{what}</Text>
                    <Text variant="label">{money(transfer.amountMinor)}</Text>
                    {mayRecord(summary.canManageSettings, summary.me.participantId, from, to) ? (
                      <Button
                        label="Record"
                        accessibilityLabel={`Record payment: ${what}, ${money(transfer.amountMinor)}`}
                        variant="secondary"
                        disabled={disabled}
                        onPress={() => router.push(newPaymentHref(tripId, from, to))}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
          <Button
            label="Record payment"
            variant="secondary"
            disabled={disabled}
            onPress={() => router.push(newPaymentHref(tripId))}
          />
        </Card>
      </View>
      <Card padding="default" style={styles.suggestions}>
        <Text variant="heading" accessibilityRole="header" aria-level={3}>
          Payment history
        </Text>
        <Text variant="caption" color="muted">
          Money paid outside TripSync. These are not expenses.
        </Text>
        {settlements.length === 0 ? (
          <Text color="muted">No payments recorded yet.</Text>
        ) : (
          <View role="list" aria-label="Payment history">
            {settlements.map((payment) => (
              <PaymentRow
                key={payment.id}
                payment={payment}
                names={names}
                money={(minor) => formatMoney(minor, payment.currency, digits)}
                menuOpen={openMenu === payment.id}
                onMenu={(open) => setOpenMenu(open ? payment.id : null)}
                busy={deleting.includes(payment.id)}
                onOpen={() => router.push(paymentHref(tripId, payment.id))}
                onDelete={() => onDelete(payment)}
              />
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
  settled: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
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
  payment: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  paymentMain: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH + 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    cursor: 'pointer',
  },
  pressed: { backgroundColor: colors.surfaceMuted },
  focused: focusRing,
  menu: { width: MIN_TOUCH, alignItems: 'center' },
});
