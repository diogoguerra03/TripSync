import { router } from 'expo-router';
import { memo, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import type { ExpenseDto, FinanceSummaryDto, SettlementDto } from '@/api/finance';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { LoadError } from '@/components/LoadError';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { formatShortDate } from '@/features/trips/format';
import { colors, focusRing, MIN_TOUCH, radii, spacing, useLayout } from '@/theme';

import { BalancesView } from './BalancesView';
import { BudgetSummary } from './BudgetSummary';
import {
  currencyHref,
  editExpenseHref,
  expenseHref,
  newExpenseHref,
  newPaymentHref,
  type ExpensesTab,
} from './hrefs';
import { balanceText, EXPENSE_CATEGORY, namesOf, type Names } from './labels';
import { formatMoney } from './money';
import { isSoloTrip } from './solo';
import { StatisticsView } from './StatisticsView';
import {
  DELETE_CONFIRM_DESCRIPTION,
  DELETE_CONFIRM_TITLE,
  DELETE_UNKNOWN_MESSAGE,
  DELETED_MESSAGE,
  describeFinanceError,
  NOT_DELETED_MESSAGE,
} from './messages';
import { useFinance } from './useFinance';
import { deletePaymentProblem, useDeletePayment } from './useDeletePayment';
import { useFinanceWrites, type DeleteOutcome } from './useFinanceWrites';
import { UncheckedNotice } from './UncheckedNotice';
import { useMarkers } from './useMarkers';
import { useProgressive, useStable } from './useProgressive';
import { usePending } from './usePending';

/** Deleting an expense, with its question and what to say afterwards. Used here and in details. */
export function useDeleteExpense(tripId: string) {
  const writes = useFinanceWrites(tripId);
  const { confirm } = useAlert();
  const toast = useToast();
  const asking = useRef(false);

  async function remove(expense: ExpenseDto): Promise<DeleteOutcome | { kind: 'kept' }> {
    if (asking.current) return { kind: 'kept' };
    asking.current = true;
    let confirmed = false;
    try {
      confirmed = await confirm({
        variant: 'danger',
        title: DELETE_CONFIRM_TITLE,
        description: DELETE_CONFIRM_DESCRIPTION,
        confirmLabel: 'Delete expense',
        cancelLabel: 'Keep expense',
        defaultFocus: 'cancel',
      });
    } finally {
      asking.current = false;
    }
    if (!confirmed) return { kind: 'kept' };
    const outcome = await writes.remove(expense.id);
    if (outcome.kind === 'deleted') {
      toast.success(DELETED_MESSAGE, { id: `expense-deleted:${expense.id}` });
    }
    return outcome;
  }

  return { remove, running: writes.running };
}

export const deleteProblem = (outcome: DeleteOutcome | { kind: 'kept' }): string | null =>
  outcome.kind === 'unknown'
    ? DELETE_UNKNOWN_MESSAGE
    : outcome.kind === 'present'
      ? NOT_DELETED_MESSAGE
      : outcome.kind === 'failed'
        ? describeFinanceError(outcome.error)
        : null;

function Stat({ label, value, wide }: { label: string; value: string; wide: boolean }) {
  return (
    <View style={[styles.stat, wide && styles.statWide]}>
      <Text variant="caption" color="muted">
        {label}
      </Text>
      <Text variant="heading">{value}</Text>
    </View>
  );
}

function Summary({
  summary,
  tripId,
  wide,
  disabled,
  solo,
}: {
  summary: FinanceSummaryDto;
  tripId: string;
  wide: boolean;
  disabled: boolean;
  /** Only the viewer's own money: one figure, no balance or payment wording (see `isSoloTrip`). */
  solo: boolean;
}) {
  const money = (minor: number) => formatMoney(minor, summary.currency, summary.minorUnitDigits);
  const { balanceMinor } = summary.me;
  return (
    <Card padding="default" accessibilityLabel="Expense summary" style={styles.summary}>
      {solo ? (
        <View style={styles.soloTotal}>
          <Text variant="caption" color="muted">
            Total spent
          </Text>
          <Text variant="title">{money(summary.totalSpentMinor)}</Text>
          <Text variant="caption" color="muted">
            {summary.expenseCount === 1 ? '1 expense' : `${summary.expenseCount} expenses`}
          </Text>
        </View>
      ) : (
        <>
          <View style={styles.balance}>
            <Icon
              name={
                balanceMinor > 0
                  ? 'arrow-down-circle-outline'
                  : balanceMinor < 0
                    ? 'arrow-up-circle-outline'
                    : 'checkmark-circle-outline'
              }
              size={24}
              color={balanceMinor < 0 ? colors.muted : colors.primary}
            />
            <Text variant="heading" style={styles.grow}>
              {balanceText(balanceMinor, summary.currency, summary.minorUnitDigits, 'you')}
            </Text>
          </View>
          <View style={styles.stats}>
            <Stat label="Total spent" value={money(summary.totalSpentMinor)} wide={wide} />
            <Stat label="You paid" value={money(summary.me.paidMinor)} wide={wide} />
            <Stat label="Your share" value={money(summary.me.shareMinor)} wide={wide} />
            <Stat label="Expenses" value={String(summary.expenseCount)} wide={wide} />
          </View>
          {summary.me.sentMinor || summary.me.receivedMinor ? (
            <Text variant="caption" color="muted">
              {`Your balance includes recorded payments: ${money(summary.me.sentMinor)} sent, ${money(summary.me.receivedMinor)} received.`}
            </Text>
          ) : null}
        </>
      )}
      <BudgetSummary summary={summary} tripId={tripId} disabled={disabled} />
      {solo && summary.currencyLocked ? null : (
        <View style={[styles.currencyRow, wide && styles.currencyRowWide]}>
          <Text variant="caption" color="muted" style={styles.grow}>
            {summary.currencyLocked
              ? `Currency: ${summary.currency}. ${summary.expenseCount > 0 ? 'Fixed since the first expense.' : 'It can no longer change.'}`
              : `Currency: ${summary.currency}`}
          </Text>
          {summary.canManageSettings && !summary.currencyLocked ? (
            <Button
              label="Change currency"
              variant="ghost"
              size="compact"
              onPress={() => router.push(currencyHref(tripId))}
            />
          ) : null}
        </View>
      )}
    </Card>
  );
}

const ExpenseRow = memo(function ExpenseRow({
  expense,
  names,
  me,
  digits,
  menuOpen,
  onMenu,
  busy,
  onOpen,
  onEdit,
  onDelete,
  solo = false,
}: {
  expense: ExpenseDto;
  names: Names;
  me: string | null;
  digits: number;
  menuOpen: boolean;
  /** The expense whose menu is open, or null. */
  onMenu: (id: string | null) => void;
  busy: boolean;
  onOpen: (expense: ExpenseDto) => void;
  onEdit: (expense: ExpenseDto) => void;
  onDelete: (expense: ExpenseDto) => void;
  /**
   * A trip whose money is only the viewer's (`isSoloTrip`): every expense is paid and shared by
   * them alone, so "Paid by" and "Your share" would only repeat the amount.
   */
  solo?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const money = (minor: number) => formatMoney(minor, expense.currency, digits);
  const mine = expense.shares.find((s) => s.participantId === me);
  const share = mine ? `Your share ${money(mine.amountMinor)}` : 'Not shared with you';
  const paid = `Paid by ${names(expense.payerParticipantId)}`;
  const options: MenuOption[] = [
    ...(expense.canEdit
      ? [
          {
            key: 'edit',
            label: 'Edit expense',
            icon: 'create-outline' as const,
            opensSurface: true,
            onSelect: () => onEdit(expense),
          },
        ]
      : []),
    ...(expense.canDelete
      ? [
          {
            key: 'delete',
            label: 'Delete expense',
            icon: 'trash-outline' as const,
            danger: true,
            opensSurface: true,
            onSelect: () => onDelete(expense),
          },
        ]
      : []),
  ];
  return (
    <View role="listitem" style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          solo
            ? `${expense.description}, ${money(expense.amountMinor)}`
            : `${expense.description}, ${money(expense.amountMinor)}, ${paid}, ${share}`
        }
        onPress={() => onOpen(expense)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={({ pressed }) => [
          styles.rowMain,
          pressed && styles.rowPressed,
          focused && Platform.OS !== 'web' && styles.focused,
        ]}
      >
        <View style={styles.icon} aria-hidden>
          <Icon name={EXPENSE_CATEGORY[expense.category].icon} size={20} color={colors.primary} />
        </View>
        <View style={styles.rowText}>
          <Text variant="label" numberOfLines={2}>
            {expense.description}
          </Text>
          {solo ? null : (
            <Text variant="caption" color="muted" numberOfLines={1}>
              {paid}
            </Text>
          )}
        </View>
        <View style={styles.rowAmounts}>
          <Text variant="label">{money(expense.amountMinor)}</Text>
          {solo ? null : (
            <Text variant="caption" color="muted">
              {share}
            </Text>
          )}
        </View>
      </Pressable>
      {options.length ? (
        <View style={styles.rowMenu}>
          <IconButton
            ref={trigger}
            icon="ellipsis-vertical"
            label={`Actions for ${expense.description}`}
            expanded={menuOpen}
            loading={busy}
            onPress={() => onMenu(menuOpen ? null : expense.id)}
          />
          {menuOpen && !busy ? (
            <MenuList
              label={`Actions for ${expense.description}`}
              trigger={trigger}
              align="end"
              onClose={() => onMenu(null)}
              options={options}
            />
          ) : null}
        </View>
      ) : (
        <View style={styles.rowMenu} />
      )}
    </View>
  );
});

/** The expenses grouped by their date, in the order the server gave. */
function byDate(expenses: readonly ExpenseDto[]): [string, ExpenseDto[]][] {
  const groups = new Map<string, ExpenseDto[]>();
  for (const expense of expenses) {
    const group = groups.get(expense.date);
    if (group) group.push(expense);
    else groups.set(expense.date, [expense]);
  }
  return [...groups];
}

type Props = {
  tripId: string;
  tab: ExpensesTab;
  onTab: (tab: ExpensesTab) => void;
  /** The section is the one being looked at. */
  active: boolean;
  disabled: boolean;
};

export function ExpensesSection({ tripId, tab, onTab, active, disabled }: Props) {
  const userId = useAuth().user?.id ?? null;
  const { isWide } = useLayout();
  const finance = useFinance(tripId, { enabled: active });
  const deletion = useDeleteExpense(tripId);
  const paymentDeletion = useDeletePayment(tripId);
  const pending = usePending(userId, tripId);
  const pendingPayment = usePending(userId, tripId, 'settlement');
  const unchecked = useMarkers(userId, tripId, 'expense').orphans;
  const uncheckedPayments = useMarkers(userId, tripId, 'settlement').orphans;
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Someone who opened the balances (by the address) keeps the full view for this visit: the
  // summary and the tabs do not change under them when they go back to the expenses.
  const [fullView, setFullView] = useState(tab === 'balances');
  if (tab === 'balances' && !fullView) setFullView(true);
  if (openMenu !== null && !active) setOpenMenu(null);
  const participants = finance.data?.summary.participants;
  const mine = finance.data?.summary.me.participantId ?? null;
  const names = useMemo(() => namesOf(participants ?? [], mine), [participants, mine]);
  const shown = useProgressive(tab === 'expenses' ? (finance.data?.expenses.length ?? 0) : 0);
  async function onDelete(expense: ExpenseDto) {
    setProblem(null);
    setProblem(deleteProblem(await deletion.remove(expense)));
  }
  const openExpense = useStable((expense: ExpenseDto) =>
    router.push(expenseHref(tripId, expense.id)),
  );
  const editExpense = useStable((expense: ExpenseDto) =>
    router.push(editExpenseHref(tripId, expense.id)),
  );
  const removeExpense = useStable((expense: ExpenseDto) => void onDelete(expense));
  // A problem belongs to the visit it happened in.
  useEffect(() => {
    if (!active) return () => setProblem(null);
  }, [active]);

  const data = finance.data;
  if (finance.unavailable) {
    return <EmptyState title="Trip not found" description={TRIP_UNAVAILABLE_MESSAGE} />;
  }
  if (!data) {
    return finance.failed ? (
      <LoadError
        title="Could not load the expenses"
        description="Check your connection and try again."
        onRetry={finance.refetch}
      />
    ) : (
      <EmptyState loading title="Loading expenses" />
    );
  }

  const { summary, expenses, settlements, settled } = data;
  // A direct link to the balances is never redirected or hidden: it shows the full view.
  const solo = !fullView && isSoloTrip(data, finance.refreshFailed);
  const digits = summary.minorUnitDigits;
  const me = summary.me.participantId;

  async function onDeletePayment(payment: SettlementDto) {
    setProblem(null);
    setProblem(deletePaymentProblem(await paymentDeletion.remove(payment)));
  }

  return (
    <View style={styles.section}>
      <SectionHeader
        title="Trip expenses"
        action={
          <Button
            label="Add expense"
            disabled={disabled}
            onPress={() => router.push(newExpenseHref(tripId))}
          />
        }
      />
      {pending?.state === 'unknown' ? (
        <Banner
          tone="error"
          message="An expense you sent may not have been added."
          action={
            <Button
              label="Review it"
              variant="secondary"
              onPress={() => router.push(newExpenseHref(tripId))}
            />
          }
        />
      ) : null}
      {pendingPayment?.state === 'unknown' ? (
        <Banner
          tone="error"
          message="A payment you sent may not have been recorded."
          action={
            <Button
              label="Review payment"
              variant="secondary"
              onPress={() => router.push(newPaymentHref(tripId))}
            />
          }
        />
      ) : null}
      {!pending && unchecked.length ? (
        <UncheckedNotice tripId={tripId} kind="expense" orphans={unchecked} />
      ) : null}
      {!pendingPayment && uncheckedPayments.length ? (
        <UncheckedNotice tripId={tripId} kind="settlement" orphans={uncheckedPayments} />
      ) : null}
      {finance.refreshFailed ? (
        <Banner
          tone="error"
          message="Showing saved figures. We couldn't refresh them."
          action={<Button label="Try again" variant="secondary" onPress={finance.refetch} />}
        />
      ) : finance.isRefreshing ? (
        <Banner tone="info" message="Updating expenses..." />
      ) : !settled ? (
        <Banner
          tone="info"
          message="The expenses changed while loading. These figures may not agree yet."
          action={<Button label="Update" variant="secondary" onPress={finance.refetch} />}
        />
      ) : null}
      {problem ? <Banner tone="error" message={problem} /> : null}

      <Summary summary={summary} tripId={tripId} wide={isWide} disabled={disabled} solo={solo} />

      <ChipGroup
        label="Show"
        kind="segmented"
        value={tab}
        onChange={onTab}
        options={[
          { value: 'expenses', label: 'Expenses' },
          ...(solo ? [] : [{ value: 'balances' as const, label: 'Balances' }]),
          { value: 'statistics', label: 'Statistics' },
        ]}
      />

      {tab === 'statistics' ? (
        <StatisticsView summary={summary} expenses={expenses} settled={settled} />
      ) : tab === 'balances' ? (
        <BalancesView
          tripId={tripId}
          summary={summary}
          settlements={settlements}
          wide={isWide}
          active={active}
          disabled={disabled}
          deleting={paymentDeletion.running}
          onDelete={(payment) => void onDeletePayment(payment)}
        />
      ) : expenses.length === 0 ? (
        <Card padding="default">
          <EmptyState
            compact
            title="No expenses yet"
            description="Add what someone paid and who shares it. TripSync works out who owes whom."
          />
        </Card>
      ) : (
        byDate(expenses.slice(0, shown)).map(([date, group]) => (
          <View key={date} style={styles.group}>
            <Text variant="label" color="muted" accessibilityRole="header" aria-level={3}>
              {formatShortDate(date) ?? date}
            </Text>
            <Card>
              <View role="list">
                {group.map((expense) => (
                  <ExpenseRow
                    key={expense.id}
                    expense={expense}
                    names={names}
                    me={me}
                    digits={digits}
                    menuOpen={openMenu === expense.id}
                    onMenu={setOpenMenu}
                    busy={deletion.running.includes(expense.id)}
                    onOpen={openExpense}
                    onEdit={editExpense}
                    onDelete={removeExpense}
                    solo={solo}
                  />
                ))}
              </View>
            </Card>
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  grow: { flex: 1, minWidth: 0 },
  summary: { gap: spacing.md },
  balance: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  soloTotal: { gap: 2 },
  // Two by two on a phone: four figures stacked would take 200 px of a small screen. On a wide
  // screen (768 px and up, so the summary is at least about 700 px wide) the four share one row.
  stats: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, rowGap: spacing.md },
  stat: { flexBasis: '40%', minWidth: 96, flexGrow: 1 },
  statWide: { flexBasis: '20%', minWidth: 120 },
  currencyRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  currencyRowWide: { flexWrap: 'nowrap' },
  group: { gap: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH + 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: spacing.md,
    paddingVertical: spacing.sm,
    cursor: 'pointer',
  },
  rowPressed: { backgroundColor: colors.surfaceMuted },
  focused: focusRing,
  icon: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, minWidth: 0 },
  rowAmounts: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '55%' },
  rowMenu: { width: MIN_TOUCH, alignItems: 'center', marginRight: spacing.xs },
});
