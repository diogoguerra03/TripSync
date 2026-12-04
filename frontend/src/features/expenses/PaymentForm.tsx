import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import type { FinanceSummaryDto, PreparedMemberDto, SettlementDto } from '@/api/finance';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { Icon } from '@/components/Icon';
import { ModalSheet } from '@/components/ModalSheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { DateField, DatePickerPanel, MAX_DATE, MIN_DATE } from '@/features/trips/DateField';
import { formatIsoParts, normalizeDateText, todayParts } from '@/features/trips/dates';
import { formatShortDate } from '@/features/trips/format';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { colors, radii, spacing, useLayout } from '@/theme';

import { newClientKey } from './clientKey';
import type { PendingCreation } from './financeCache';
import { expensesHref, newPaymentHref } from './hrefs';
import { balanceText, namesOf } from './labels';
import { amountText, formatMoney, moneyProblemMessage, parseMoney, type Currency } from './money';
import {
  describePaymentError,
  PAYMENT_ADDED_MESSAGE,
  PAYMENT_ALREADY_DELETED_MESSAGE,
  PAYMENT_INTRO,
  PAYMENT_NOT_YOURS_MESSAGE,
  PAYMENT_UNKNOWN_MESSAGE,
  SIMILAR_PAYMENT_MESSAGE,
  CANCEL_FULL_MESSAGE,
  CANNOT_READ_MARKERS_MESSAGE,
  MEMORY_ONLY_MESSAGE,
} from './messages';
import {
  buildPayment,
  mayRecord,
  myParticipantId,
  NOTE_MAX,
  overpayment,
  paymentPeople,
  previewOf,
  similarRecorded,
  type PaymentDraft,
  type PaymentErrors,
} from './payment';
import { UncheckedNotice } from './UncheckedNotice';
import { useFinanceWrites } from './useFinanceWrites';
import { useMarkers } from './useMarkers';

export const CONFIRM_SECOND_LABEL = 'It is a second payment';
/** How long a confirming button that has just appeared or changed ignores presses. */
export const SETTLE_MS = 800;
/** Below this window height the notice would leave the footer no room: it goes in the body. */
const SHORT_SCREEN = 560;
export const SHORT_SCREEN_HINT = 'A similar payment was just recorded. Scroll up to confirm it.';

/** What is being recorded, and which similar payments have been put before the user for it. */
type Seen = { intent: string; ids: string[] };

const intentOf = (from: string, to: string, amountMinor: number | null, date: string) =>
  JSON.stringify([from, to, amountMinor, date]);

const sentAs = (input: PendingCreation<'settlement'>['input']): Seen => ({
  intent: intentOf(input.fromParticipantId, input.toParticipantId, input.amountMinor, input.date),
  ids: input.confirmedSimilarIds ?? [],
});

const DISCARD = {
  title: 'Discard this payment record?',
  description: 'What you typed will be lost.',
};

/** Back to where the dialog came from, or to the balances when it was opened directly. */
export function leavePaymentDialog(tripId: string) {
  if (router.canGoBack()) router.back();
  else router.replace(expensesHref(tripId, 'balances'));
}

function Warning({ message }: { message: string }) {
  return (
    <View style={styles.warning} role="status">
      <Icon name="alert-circle-outline" size={20} color={colors.accentStrong} />
      <Text variant="label" style={styles.grow}>
        {message}
      </Text>
    </View>
  );
}

type Props = {
  tripId: string;
  summary: FinanceSummaryDto;
  settlements: SettlementDto[];
  /** The figures and the history are of one state: only then is anything previewed from them. */
  settled: boolean;
  prepared: PreparedMemberDto[] | null;
  /** The history limit kept the server from preparing everybody. */
  limited: boolean;
  /** The two people of the suggestion the dialog was opened from, if any. */
  suggested: { from: string; to: string } | null;
  pending: PendingCreation<'settlement'> | null;
  lost: boolean;
};

export function PaymentForm({
  tripId,
  summary,
  settlements,
  settled,
  prepared,
  limited,
  suggested,
  pending,
  lost,
}: Props) {
  const userId = useAuth().user?.id ?? null;
  const toast = useToast();
  const writes = useFinanceWrites(tripId);
  const guard = useDiscardGuard(DISCARD, { returnTo: newPaymentHref(tripId) });
  const { setDirty, setSaving: setGuardSaving } = guard;

  const people = paymentPeople(summary, prepared);
  const me = myParticipantId(summary, prepared);
  const isOwner = summary.canManageSettings;
  const names = namesOf(summary.participants, summary.me.participantId);

  const [money, setMoney] = useState<{ currency: Currency; digits: number }>(() => {
    const currency = pending?.input.currency ?? summary.currency;
    const digits =
      currency === summary.currency ? summary.minorUnitDigits : currency === 'JPY' ? 0 : 2;
    return { currency, digits };
  });
  const [initial] = useState<PaymentDraft>(() => {
    if (pending) {
      const sent = pending.input;
      return {
        from: sent.fromParticipantId,
        to: sent.toParticipantId,
        amount: amountText(sent.amountMinor, money.digits),
        date: sent.date,
        note: sent.note ?? '',
      };
    }
    const date = formatIsoParts(todayParts(new Date()));
    const known = (id: string) => people.some((p) => p.id === id);
    if (suggested && known(suggested.from) && known(suggested.to)) {
      const amount = summary.suggestedTransfers.find(
        (t) => t.fromParticipantId === suggested.from && t.toParticipantId === suggested.to,
      )?.amountMinor;
      return {
        ...suggested,
        amount: amount === undefined ? '' : amountText(amount, money.digits),
        date,
        note: '',
      };
    }
    return { from: me && known(me) ? me : '', to: '', amount: '', date, note: '' };
  });
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<PaymentErrors>({});
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [writeLost, setWriteLost] = useState(false);
  const { orphans, unreadable } = useMarkers(userId, tripId, 'settlement');
  const unchecked = pending === null && orphans.length > 0;
  const [calendar, setCalendar] = useState(false);
  const dateInput = useRef<TextInputInstance>(null);
  const closeCalendar = () => {
    setCalendar(false);
    dateInput.current?.focus();
  };
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Opened while another instance's request was still on its way: if that one is settled, this
  // dialog must not turn into a second, editable copy of what was sent.
  const [watching] = useState(pending?.state === 'sending');
  useEffect(() => {
    if (watching && pending === null && !running.current) leavePaymentDialog(tripId);
  }, [watching, pending, tripId]);

  /** The submission whose outcome is unknown: the form shows it and changes nothing. */
  const unsettled = pending !== null && !saving ? pending : null;
  const locked = unsettled !== null;
  const busy = saving || pending?.state === 'sending';
  const dirty = !done && !locked && JSON.stringify(values) !== JSON.stringify(initial);
  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);
  useEffect(() => {
    setGuardSaving(saving);
  }, [saving, setGuardSaving]);

  const set = <K extends keyof PaymentDraft>(key: K, value: PaymentDraft[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const eligible = new Set(people.map((p) => p.id));
  // Somebody chosen who is not allowed any more stays visible, so that they can be changed.
  const shown = [
    ...people,
    ...[values.from, values.to]
      .filter((id) => id && !eligible.has(id))
      .map((id) => ({ id, name: names(id), former: false })),
  ];
  const option = (p: (typeof shown)[number]) => ({
    value: p.id,
    label: p.former ? `${p.name} (former member)` : p.name,
  });

  const typed = parseMoney(values.amount, money.digits);
  const amountMinor = typed.ok ? typed.minor : null;
  const show = (minor: number) => formatMoney(minor, money.currency, money.digits);
  const currencyMoved = money.currency !== summary.currency;
  const away = lost || writeLost;
  const notYours =
    Boolean(values.from && values.to) && !mayRecord(isOwner, me, values.from, values.to);
  const unconfirmable = currencyMoved || away || notYours || unchecked;

  const complete =
    !locked &&
    !currencyMoved &&
    amountMinor !== null &&
    values.from !== '' &&
    values.to !== '' &&
    values.from !== values.to;
  // Only from figures known to be of one state.
  const informed = complete && settled;
  const preview = informed ? previewOf(summary, values.from, values.to, amountMinor) : null;
  const over = informed ? overpayment(summary, values.from, values.to, amountMinor) : null;
  /** What is shown as possibly the same money, and so confirmed by recording all the same. */
  const similar = complete
    ? similarRecorded(
        settlements,
        values.from,
        values.to,
        amountMinor,
        normalizeDateText(values.date),
      )
    : [];

  // "Record anyway" confirms what was there to be read when it was pressed. A similar payment that
  // arrives by itself, with nothing here changed, is confirmed separately first: otherwise a press
  // already on its way to "Record payment" would confirm what nobody has read.
  const intent = complete
    ? intentOf(values.from, values.to, amountMinor, normalizeDateText(values.date))
    : '';
  // A submission under way or unsettled has confirmed what it carried, nothing that came since.
  const [seen, setSeen] = useState<Seen>(() =>
    pending ? sentAs(pending.input) : { intent, ids: similar.map((s) => s.id) },
  );
  if (pending === null && !saving && seen.intent !== intent) {
    setSeen({ intent, ids: similar.map((s) => s.id) });
  }
  const arrived =
    !locked &&
    !busy &&
    !done &&
    seen.intent === intent &&
    similar.some((s) => !seen.ids.includes(s.id));

  // The notice and its button appear by themselves, and the dialog moves as they come and go: a
  // press already on its way must neither confirm what has not been read nor record right after.
  const arrivedKey = arrived ? JSON.stringify(similar.map((s) => s.id)) : '';
  const [readable, setReadable] = useState('');
  useEffect(() => {
    if (!arrivedKey) return;
    const timer = setTimeout(() => setReadable(arrivedKey), SETTLE_MS);
    return () => {
      clearTimeout(timer);
      setReadable('');
    };
  }, [arrivedKey]);
  const [justConfirmed, setJustConfirmed] = useState(false);
  useEffect(() => {
    if (!justConfirmed) return;
    const timer = setTimeout(() => setJustConfirmed(false), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [justConfirmed]);
  const primary = useRef<ComponentRef<typeof View>>(null);
  const shortScreen = useLayout().windowHeight < SHORT_SCREEN;

  function confirmSecond() {
    if (readable !== arrivedKey) return;
    setSeen({ intent, ids: similar.map((s) => s.id) });
    setJustConfirmed(true);
    // This button goes away: the focus stays in the dialog, beside what comes next.
    primary.current?.focus?.();
  }

  const similarText = similar.length
    ? `A payment of ${show(similar[0].amountMinor)} from ${names(values.from)} to ${names(values.to)} is already recorded on ${similar
        .map((s) => formatShortDate(s.date) ?? s.date)
        .join(', ')}. Record it again only if the money was paid twice.`
    : '';
  const similarWarning = similarText && !arrived ? <Warning message={similarText} /> : null;
  const arrivedNotice = arrived ? (
    <Banner
      tone="warning"
      compact
      announce
      message={similarText}
      action={
        <Button
          label={CONFIRM_SECOND_LABEL}
          variant="secondary"
          onPress={confirmSecond}
          inactive={readable !== arrivedKey}
        />
      }
    />
  ) : null;
  /** The server saw one this form had not: it is shown beside what the server said. */
  const refusedAsSimilar = notice === SIMILAR_PAYMENT_MESSAGE;

  const after = (id: string, balance: number) =>
    id === summary.me.participantId
      ? balanceText(balance, money.currency, money.digits, 'you')
      : `${names(id)}: ${balanceText(balance, money.currency, money.digits, 'they')}`;

  /** `arrived` is worked out above, from what is shown. */
  const blocked = unconfirmable || arrived || justConfirmed;

  function finish(message: string, tone: 'success' | 'info' = 'success') {
    setDone(true);
    guard.bypassGuard();
    if (guard.navigation.isFocused()) leavePaymentDialog(tripId);
    else if (guard.navigation.canGoBack()) guard.navigation.goBack();
    try {
      toast[tone](message, { id: `payment:${tripId}` });
    } catch {
      // A toast is a courtesy.
    }
  }

  async function record(input: PendingCreation<'settlement'>['input']) {
    if (running.current) return;
    running.current = true;
    setSeen(sentAs(input));
    setNotice(null);
    setSaving(true);
    setGuardSaving(true);
    try {
      const outcome = await writes.pay(input);
      if (!mounted.current) return;
      switch (outcome.kind) {
        case 'created':
          finish(PAYMENT_ADDED_MESSAGE);
          return;
        case 'gone':
          finish(PAYMENT_ALREADY_DELETED_MESSAGE, 'info');
          return;
        case 'failed':
          setNotice(describePaymentError(outcome.error));
          return;
        case 'unavailable':
          setWriteLost(true);
          return;
        case 'unknown':
          if (outcome.full) setNotice(CANCEL_FULL_MESSAGE);
          return;
        // 'blocked' leaves the unsettled one, which the form then shows.
      }
    } finally {
      running.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  function submit() {
    if (unsettled) {
      // The same key and the same body, exactly as sent.
      void record(unsettled.input);
      return;
    }
    if (blocked || busy || userId === null) return;
    const date = normalizeDateText(values.date);
    if (date !== values.date) setValues((v) => ({ ...v, date }));
    const built = buildPayment(
      { ...values, date },
      money.currency,
      money.digits,
      eligible,
      isOwner,
      me,
    );
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    // A new key for a new intention; it stays with this body until the server answers clearly.
    void record({
      ...built.input,
      clientKey: newClientKey(),
      ...(similar.length ? { confirmedSimilarIds: similar.map((s) => s.id) } : null),
    });
  }

  const close = () =>
    void guard.requestClose(() => {
      if (away) router.navigate('/');
      else leavePaymentDialog(tripId);
    });

  if (away) {
    return (
      <ModalSheet title="Record payment" onClose={close}>
        <EmptyState
          title="Trip not found"
          description={TRIP_UNAVAILABLE_MESSAGE}
          action={<Button label="Back to My Trips" onPress={close} />}
        />
      </ModalSheet>
    );
  }

  const fieldError = (message: string | undefined) =>
    message ? (
      <Text variant="caption" color="error" role="alert">
        {message}
      </Text>
    ) : null;

  return (
    <ModalSheet
      title="Record payment"
      onClose={close}
      closeDisabled={saving}
      dismissOnBackdrop={false}
      footer={
        <View style={styles.form}>
          {/* Beside the buttons, so that why "Record payment" stopped working can be seen. */}
          {!shortScreen ? (
            arrivedNotice
          ) : arrived ? (
            <Text variant="caption">{SHORT_SCREEN_HINT}</Text>
          ) : null}
          <FormActions
            cancel={
              <Button
                label={locked ? 'Close' : 'Cancel'}
                variant="secondary"
                onPress={close}
                inactive={saving}
              />
            }
            primary={
              <Button
                ref={primary}
                label={
                  locked
                    ? 'Send again'
                    : similar.length && !arrived
                      ? 'Record anyway'
                      : 'Record payment'
                }
                onPress={submit}
                loading={busy}
                // Not `disabled`: the focus may be on it when it stops being usable.
                inactive={!locked && blocked}
              />
            }
          />
        </View>
      }
    >
      <View style={styles.form}>
        <Text color="muted">{PAYMENT_INTRO}</Text>
        {locked ? <Banner tone="error" message={PAYMENT_UNKNOWN_MESSAGE} /> : null}
        {locked && unsettled.stored === false ? (
          <Banner tone="info" message={MEMORY_ONLY_MESSAGE} />
        ) : null}
        {!locked && unreadable ? (
          <Banner tone="info" message={CANNOT_READ_MARKERS_MESSAGE} />
        ) : null}
        {unchecked && !saving ? (
          <UncheckedNotice tripId={tripId} kind="settlement" orphans={orphans} />
        ) : null}
        {notice && (!locked || notice === CANCEL_FULL_MESSAGE) ? (
          <Banner tone="error" message={notice} />
        ) : null}
        {shortScreen ? arrivedNotice : null}
        {refusedAsSimilar && !locked ? similarWarning : null}
        {limited && !locked ? (
          <Banner
            tone="info"
            message="This trip's expense history is full, so some members could not be prepared and can't be chosen."
          />
        ) : null}
        {currencyMoved && !locked ? (
          <Banner
            tone="error"
            message={`The trip's currency is now ${summary.currency}. The amount here is in ${money.currency}.`}
            action={
              <Button
                label={`Switch to ${summary.currency} and check the amount`}
                variant="secondary"
                onPress={() =>
                  setMoney({ currency: summary.currency, digits: summary.minorUnitDigits })
                }
              />
            }
          />
        ) : null}

        <View style={styles.field}>
          <Text variant="label">Paid by</Text>
          <ChipGroup
            label="Paid by"
            kind="choice"
            value={values.from}
            onChange={(from) => {
              set('from', from);
              // Nobody pays themselves.
              if (from === values.to) set('to', '');
            }}
            disabled={locked || busy}
            options={shown.map(option)}
          />
          {fieldError(errors.from)}
        </View>
        <View style={styles.field}>
          <Text variant="label">Paid to</Text>
          <ChipGroup
            label="Paid to"
            kind="choice"
            value={values.to}
            onChange={(to) => set('to', to)}
            disabled={locked || busy}
            options={shown.filter((p) => p.id !== values.from).map(option)}
          />
          {fieldError(errors.to ?? (notYours && !locked ? PAYMENT_NOT_YOURS_MESSAGE : undefined))}
        </View>
        <TextField
          label={`Amount (${money.currency})`}
          value={values.amount}
          onChangeText={(text) => set('amount', text)}
          keyboardType="decimal-pad"
          inputMode="decimal"
          editable={!locked && !busy}
          error={
            errors.amount ??
            (values.amount && !typed.ok ? moneyProblemMessage(typed.problem, money.digits) : null)
          }
        />
        {over ? (
          <Warning
            message={`${
              over.suggested === null
                ? 'This is more than is open between these two balances.'
                : `This is more than the ${show(over.suggested)} suggested.`
            } Balances may reverse, and other suggested payments may change. You can still record it.`}
          />
        ) : null}
        {preview ? (
          <View style={styles.preview} role="group" aria-label="Balances after this payment">
            <Text variant="caption" color="muted">
              After this payment, from the latest figures
            </Text>
            <Text variant="label">{after(values.from, preview.from)}</Text>
            <Text variant="label">{after(values.to, preview.to)}</Text>
          </View>
        ) : null}
        <DateField
          ref={dateInput}
          label="Payment date"
          value={values.date}
          onChange={(date) => set('date', date)}
          onBlur={() => set('date', normalizeDateText(values.date))}
          onSubmitEditing={() => set('date', normalizeDateText(values.date))}
          error={errors.date}
          calendarOpen={calendar}
          onToggleCalendar={() => setCalendar((open) => !open)}
          editable={!locked && !busy}
        />
        {calendar && !locked && !busy ? (
          <DatePickerPanel
            label="payment date"
            value={values.date}
            min={MIN_DATE}
            max={MAX_DATE}
            onSelect={(date) => {
              set('date', date);
              closeCalendar();
            }}
            onClose={closeCalendar}
          />
        ) : null}
        <TextField
          label="Note (optional)"
          value={values.note}
          onChangeText={(text) => set('note', text)}
          multiline
          maxLength={NOTE_MAX}
          editable={!locked && !busy}
          error={errors.note}
        />
        {refusedAsSimilar ? null : similarWarning}
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  field: { gap: spacing.xs },
  grow: { flex: 1, minWidth: 0 },
  warning: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.accentStrong,
  },
  preview: {
    gap: 2,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceMuted,
  },
});
