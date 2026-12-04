import {
  router,
  useIsFocused,
  useLocalSearchParams,
  useNavigation,
  usePreventRemove,
} from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ExpenseDto, PreparedMemberDto } from '@/api/finance';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { ModalSheet } from '@/components/ModalSheet';
import { useLockTabBar } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { formatShortDate } from '@/features/trips/format';
import { spacing } from '@/theme';

import { ExpenseForm, leaveDialog } from './ExpenseForm';
import { deleteProblem, useDeleteExpense } from './ExpensesSection';
import { editExpenseHref } from './hrefs';
import { EXPENSE_CATEGORY, namesOf } from './labels';
import { formatMoney } from './money';
import { EXPENSE_GONE_MESSAGE } from './messages';
import { useFinance, type Finance, type FinanceResult } from './useFinance';
import { usePending } from './usePending';
import { usePrepare } from './usePrepare';
import { Waiting } from './Waiting';

const first = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? '';

function useParams() {
  const params = useLocalSearchParams<{ id: string; expenseId?: string }>();
  return { tripId: first(params.id), expenseId: first(params.expenseId) };
}

const problem = (title: string, retry: () => void) => (
  <LoadError title={title} description="Check your connection and try again." onRetry={retry} />
);

/** The finance data as first complete, so that an open form never goes away under the user. */
function useShown<T>(value: T | undefined): T | undefined {
  const [shown, setShown] = useState(value);
  if (shown === undefined && value !== undefined) setShown(value);
  return value ?? shown;
}

export function NewExpenseScreen() {
  useLockTabBar();
  const { tripId } = useParams();
  const userId = useAuth().user?.id ?? null;
  // Keyed by account and trip: nothing typed carries over to another.
  return <NewExpense key={`${userId}:${tripId}`} tripId={tripId} userId={userId} />;
}

function NewExpense({ tripId, userId }: { tripId: string; userId: string | null }) {
  const focused = useIsFocused();
  const pending = usePending(userId, tripId);
  // An unsettled submission is only sent again: nobody needs preparing for that. Once it is
  // settled (a refusal leaves the form editable), the people are prepared like for any form.
  const [recovering] = useState(pending !== null);
  const finance = useFinance(tripId, { enabled: focused });
  const prepare = usePrepare(tripId, focused && pending === null);
  const data = useShown(finance.data);
  const lost = finance.unavailable || prepare.unavailable;

  const members: PreparedMemberDto[] | null | undefined =
    prepare.prepared?.kind === 'ready'
      ? prepare.prepared.members
      : prepare.prepared?.kind === 'limit' || recovering
        ? null
        : undefined;
  // Once shown, the form stays whatever is read or asked afterwards.
  const [ready, setReady] = useState<{ members: PreparedMemberDto[] | null } | null>(null);
  if (!ready && data && finance.verified && members !== undefined) setReady({ members });

  if (ready && data) {
    return (
      <ExpenseForm
        tripId={tripId}
        summary={data.summary}
        prepared={members ?? ready.members}
        limited={prepare.prepared?.kind === 'limit'}
        first={null}
        pending={pending}
        lost={lost}
        onReload={finance.refetch}
      />
    );
  }
  return (
    <Waiting title="Add expense" lost={lost} onClose={() => leaveDialog(tripId)}>
      {finance.failed || (finance.refreshFailed && !finance.verified) ? (
        problem('Could not load the expenses', finance.refetch)
      ) : prepare.failed ? (
        problem("Couldn't prepare the people on this trip", prepare.retry)
      ) : (
        <EmptyState loading title="Preparing the expense" />
      )}
    </Waiting>
  );
}

export function EditExpenseScreen() {
  useLockTabBar();
  const { tripId, expenseId } = useParams();
  const userId = useAuth().user?.id ?? null;
  return (
    <EditExpense key={`${userId}:${tripId}:${expenseId}`} tripId={tripId} expenseId={expenseId} />
  );
}

function EditExpense({ tripId, expenseId }: { tripId: string; expenseId: string }) {
  const focused = useIsFocused();
  const finance = useFinance(tripId, { enabled: focused });
  const data = useShown(finance.data);
  const current = finance.data?.expenses.find((e) => e.id === expenseId);
  const [shown, setShown] = useState<ExpenseDto | undefined>();
  if (!shown && current && finance.verified) setShown(current);
  // Prepared only when somebody on the trip has no identity yet, as first read: somebody joining
  // while the dialog is open must not send a request on their own.
  const [needed, setNeeded] = useState<boolean>();
  if (needed === undefined && data && finance.verified) {
    setNeeded(data.summary.participants.some((p) => p.currentMember && p.participantId === null));
  }
  const prepare = usePrepare(tripId, focused && needed === true);
  const lost = finance.unavailable || prepare.unavailable;
  const members: PreparedMemberDto[] | null | undefined =
    prepare.prepared?.kind === 'ready'
      ? prepare.prepared.members
      : prepare.prepared?.kind === 'limit'
        ? null
        : data && needed === false
          ? []
          : undefined;
  const [ready, setReady] = useState<{ members: PreparedMemberDto[] | null } | null>(null);
  if (!ready && shown && members !== undefined) setReady({ members });

  if (ready && data && shown) {
    if (!shown.canEdit) {
      return (
        <Waiting title="Edit expense" lost={lost} onClose={() => leaveDialog(tripId)}>
          <EmptyState
            title="You can't edit this expense"
            description="Only the trip owner or the person who added it can."
          />
        </Waiting>
      );
    }
    return (
      <ExpenseForm
        tripId={tripId}
        summary={data.summary}
        prepared={ready.members}
        limited={prepare.prepared?.kind === 'limit'}
        first={shown}
        latest={current}
        gone={finance.verified && Boolean(finance.data) && !current}
        lost={lost}
        onReload={finance.refetch}
      />
    );
  }
  return (
    <Waiting title="Edit expense" lost={lost} onClose={() => leaveDialog(tripId)}>
      {finance.verified && !current ? (
        <EmptyState title="Expense not found" description={EXPENSE_GONE_MESSAGE} />
      ) : finance.failed || (finance.refreshFailed && !finance.verified) ? (
        problem('Could not load this expense', finance.refetch)
      ) : prepare.failed ? (
        problem("Couldn't prepare the people on this trip", prepare.retry)
      ) : (
        <EmptyState loading title="Loading expense" />
      )}
    </Waiting>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.line}>
      <Text variant="caption" color="muted">
        {label}
      </Text>
      <Text selectable>{value}</Text>
    </View>
  );
}

function Details({
  tripId,
  data,
  expense,
  finance,
}: {
  tripId: string;
  data: Finance;
  expense: ExpenseDto;
  finance: FinanceResult;
}) {
  const { summary } = data;
  const money = (minor: number) => formatMoney(minor, expense.currency, summary.minorUnitDigits);
  const names = namesOf(summary.participants, summary.me.participantId);
  const author = summary.participants.find((p) => p.userId === expense.createdByUserId);
  const deletion = useDeleteExpense(tripId);
  const [failure, setFailure] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const navigation = useNavigation();
  const close = () => leaveDialog(tripId);
  // The hardware and browser Back button wait for the delete, like the dialog's own ways out.
  usePreventRemove(deleting, () => {});
  const [deleted, setDeleted] = useState(false);
  // Leave only once the delete no longer holds the dialog, and only if it is the one in front.
  useEffect(() => {
    if (deleted && !deleting && navigation.isFocused()) leaveDialog(tripId);
  }, [deleted, deleting, navigation, tripId]);

  async function remove() {
    setFailure(null);
    setDeleting(true);
    const outcome = await deletion.remove(expense);
    setDeleting(false);
    if (outcome.kind === 'deleted') setDeleted(true);
    else setFailure(deleteProblem(outcome));
  }

  return (
    <ModalSheet
      title={expense.description}
      onClose={close}
      closeDisabled={deleting}
      footer={
        <View style={styles.actions}>
          {expense.canDelete ? (
            <Button
              label="Delete expense"
              variant="ghost"
              tone="danger"
              loading={deletion.running.includes(expense.id)}
              onPress={() => void remove()}
            />
          ) : null}
          <View style={styles.grow} />
          {expense.canEdit ? (
            <Button
              label="Edit expense"
              inactive={deleting}
              onPress={() => router.push(editExpenseHref(tripId, expense.id))}
            />
          ) : (
            <Button label="Done" variant="secondary" onPress={close} />
          )}
        </View>
      }
    >
      <View style={styles.stack}>
        {failure ? <Banner tone="error" message={failure} /> : null}
        {finance.refreshFailed ? (
          <Banner tone="error" message="Showing saved details. We couldn't refresh them." />
        ) : null}
        <Text variant="title">{money(expense.amountMinor)}</Text>
        <Line label="Paid by" value={names(expense.payerParticipantId)} />
        <Line label="Date" value={formatShortDate(expense.date) ?? expense.date} />
        <Line label="Category" value={EXPENSE_CATEGORY[expense.category].label} />
        <View style={styles.line}>
          <Text variant="caption" color="muted">
            {expense.splitMethod === 'EQUAL' ? 'Split equally' : 'Split by exact amounts'}
          </Text>
          <View role="list" aria-label="Shares">
            {expense.shares.map((share) => (
              <View key={share.participantId} role="listitem" style={styles.share}>
                <Text style={styles.grow}>{names(share.participantId)}</Text>
                <Text variant="label">{money(share.amountMinor)}</Text>
              </View>
            ))}
          </View>
        </View>
        {expense.notes ? <Line label="Notes" value={expense.notes} /> : null}
        {author ? <Line label="Added by" value={author.displayName} /> : null}
      </View>
    </ModalSheet>
  );
}

export function ExpenseDetailsScreen() {
  useLockTabBar();
  const { tripId, expenseId } = useParams();
  const userId = useAuth().user?.id ?? null;
  return (
    <ExpenseDetails
      key={`${userId}:${tripId}:${expenseId}`}
      tripId={tripId}
      expenseId={expenseId}
    />
  );
}

/** Everything about one expense, from the list the trip already reads: there is no other request. */
function ExpenseDetails({ tripId, expenseId }: { tripId: string; expenseId: string }) {
  const focused = useIsFocused();
  const finance = useFinance(tripId, { enabled: focused });
  const expense = finance.data?.expenses.find((e) => e.id === expenseId);
  if (finance.data && expense) {
    return <Details tripId={tripId} data={finance.data} expense={expense} finance={finance} />;
  }
  return (
    <Waiting title="Expense" lost={finance.unavailable} onClose={() => leaveDialog(tripId)}>
      {finance.data && finance.verified ? (
        <EmptyState title="Expense not found" description={EXPENSE_GONE_MESSAGE} />
      ) : finance.failed || finance.refreshFailed ? (
        problem('Could not load this expense', finance.refetch)
      ) : (
        <EmptyState loading title="Loading expense" />
      )}
    </Waiting>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.md },
  line: { gap: 2 },
  share: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1 },
});
