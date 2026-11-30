import { useIsFocused, useLocalSearchParams, useNavigation, usePreventRemove } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PreparedMemberDto, SettlementDto } from '@/api/finance';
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

import { namesOf } from './labels';
import { formatMoney } from './money';
import { PAYMENT_GONE_MESSAGE } from './messages';
import { leavePaymentDialog, PaymentForm } from './PaymentForm';
import { useFinance, type Finance } from './useFinance';
import { deletePaymentProblem, useDeletePayment } from './useDeletePayment';
import { usePending } from './usePending';
import { usePrepare } from './usePrepare';
import { Waiting } from './Waiting';

const first = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? '';

const problem = (title: string, retry: () => void) => (
  <LoadError title={title} description="Check your connection and try again." onRetry={retry} />
);

export function NewPaymentScreen() {
  useLockTabBar();
  const params = useLocalSearchParams<{ id: string; from?: string; to?: string }>();
  const tripId = first(params.id);
  const from = first(params.from);
  const to = first(params.to);
  const userId = useAuth().user?.id ?? null;
  // Keyed by account and trip: nothing typed carries over to another.
  return (
    <NewPayment
      key={`${userId}:${tripId}`}
      tripId={tripId}
      userId={userId}
      suggested={from && to ? { from, to } : null}
    />
  );
}

function NewPayment({
  tripId,
  userId,
  suggested,
}: {
  tripId: string;
  userId: string | null;
  suggested: { from: string; to: string } | null;
}) {
  const focused = useIsFocused();
  const pending = usePending(userId, tripId, 'settlement');
  // An unsettled submission is only sent again: nobody needs preparing for that.
  const [recovering] = useState(pending !== null);
  const finance = useFinance(tripId, { enabled: focused });
  const prepare = usePrepare(tripId, focused && pending === null);
  // The figures as first complete, so that an open form never goes away under the user.
  const [kept, setKept] = useState<Finance | undefined>(finance.data);
  if (kept === undefined && finance.data !== undefined) setKept(finance.data);
  const data = finance.data ?? kept;
  const lost = finance.unavailable || prepare.unavailable;

  const members: PreparedMemberDto[] | null | undefined =
    prepare.prepared?.kind === 'ready'
      ? prepare.prepared.members
      : prepare.prepared?.kind === 'limit' || recovering
        ? null
        : undefined;
  const [ready, setReady] = useState<{ members: PreparedMemberDto[] | null } | null>(null);
  if (!ready && data && finance.verified && members !== undefined) setReady({ members });

  if (ready && data) {
    return (
      <PaymentForm
        tripId={tripId}
        summary={data.summary}
        settlements={data.settlements}
        settled={data.settled && !finance.refreshFailed}
        prepared={members ?? ready.members}
        limited={prepare.prepared?.kind === 'limit'}
        suggested={suggested}
        pending={pending}
        lost={lost}
      />
    );
  }
  return (
    <Waiting title="Record payment" lost={lost} onClose={() => leavePaymentDialog(tripId)}>
      {finance.failed || (finance.refreshFailed && !finance.verified) ? (
        problem('Could not load the balances', finance.refetch)
      ) : prepare.failed ? (
        problem("Couldn't prepare the people on this trip", prepare.retry)
      ) : (
        <EmptyState loading title="Preparing the payment" />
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
  payment,
  stale,
}: {
  tripId: string;
  data: Finance;
  payment: SettlementDto;
  stale: boolean;
}) {
  const { summary } = data;
  const names = namesOf(summary.participants, summary.me.participantId);
  const author = summary.participants.find((p) => p.userId === payment.createdByUserId);
  const deletion = useDeletePayment(tripId);
  const [failure, setFailure] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const navigation = useNavigation();
  const close = () => leavePaymentDialog(tripId);
  // The hardware and browser Back button wait for the delete, like the dialog's own ways out.
  usePreventRemove(deleting, () => {});
  // Leave only once the delete no longer holds the dialog, and only if it is the one in front.
  useEffect(() => {
    if (deleted && !deleting && navigation.isFocused()) leavePaymentDialog(tripId);
  }, [deleted, deleting, navigation, tripId]);

  async function remove() {
    setFailure(null);
    setDeleting(true);
    const outcome = await deletion.remove(payment);
    setDeleting(false);
    if (outcome.kind === 'deleted') setDeleted(true);
    else setFailure(deletePaymentProblem(outcome));
  }

  return (
    <ModalSheet
      title="Payment record"
      onClose={close}
      closeDisabled={deleting}
      footer={
        <View style={styles.actions}>
          {payment.canDelete ? (
            <Button
              label="Delete payment"
              variant="ghost"
              tone="danger"
              loading={deletion.running.includes(payment.id)}
              onPress={() => void remove()}
            />
          ) : null}
          <View style={styles.grow} />
          <Button label="Done" variant="secondary" onPress={close} />
        </View>
      }
    >
      <View style={styles.stack}>
        {failure ? <Banner tone="error" message={failure} /> : null}
        {stale ? (
          <Banner tone="error" message="Showing saved details. We couldn't refresh them." />
        ) : null}
        <Text variant="title">
          {formatMoney(payment.amountMinor, payment.currency, summary.minorUnitDigits)}
        </Text>
        <Line label="Paid by" value={names(payment.fromParticipantId)} />
        <Line label="Paid to" value={names(payment.toParticipantId)} />
        <Line label="Payment date" value={formatShortDate(payment.date) ?? payment.date} />
        {payment.note ? <Line label="Note" value={payment.note} /> : null}
        {author ? <Line label="Recorded by" value={author.displayName} /> : null}
        <Text variant="caption" color="muted">
          A record of money paid outside TripSync. It is not an expense.
        </Text>
      </View>
    </ModalSheet>
  );
}

export function PaymentDetailsScreen() {
  useLockTabBar();
  const params = useLocalSearchParams<{ id: string; settlementId?: string }>();
  const tripId = first(params.id);
  const settlementId = first(params.settlementId);
  const userId = useAuth().user?.id ?? null;
  return (
    <PaymentDetails
      key={`${userId}:${tripId}:${settlementId}`}
      tripId={tripId}
      settlementId={settlementId}
    />
  );
}

/** One record, from the history the trip already reads: there is no other request. */
function PaymentDetails({ tripId, settlementId }: { tripId: string; settlementId: string }) {
  const focused = useIsFocused();
  const finance = useFinance(tripId, { enabled: focused });
  const payment = finance.data?.settlements.find((s) => s.id === settlementId);
  if (finance.data && payment) {
    return (
      <Details
        tripId={tripId}
        data={finance.data}
        payment={payment}
        stale={finance.refreshFailed}
      />
    );
  }
  return (
    <Waiting
      title="Payment record"
      lost={finance.unavailable}
      onClose={() => leavePaymentDialog(tripId)}
    >
      {finance.data && finance.verified ? (
        <EmptyState title="Payment not found" description={PAYMENT_GONE_MESSAGE} />
      ) : finance.failed || finance.refreshFailed ? (
        problem('Could not load this payment', finance.refetch)
      ) : (
        <EmptyState loading title="Loading payment" />
      )}
    </Waiting>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.md },
  line: { gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1 },
});
