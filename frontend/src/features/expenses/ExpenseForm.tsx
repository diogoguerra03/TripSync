import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import {
  EXPENSE_CATEGORIES,
  type ExpenseDto,
  type FinancePersonDto,
  type FinanceSummaryDto,
  type PreparedMemberDto,
} from '@/api/finance';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { ModalSheet } from '@/components/ModalSheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { deletedWhileEditing } from '@/features/realtime/messages';
import { DateField, DatePickerPanel, MAX_DATE, MIN_DATE } from '@/features/trips/DateField';
import { formatIsoParts, normalizeDateText, todayParts } from '@/features/trips/dates';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { spacing } from '@/theme';

import { newClientKey } from './clientKey';
import {
  buildInput,
  draftOf,
  draftOfInput,
  emptyDraft,
  NOTES_MAX,
  rebase,
  withTheirMoney,
  DESCRIPTION_MAX,
  type DraftErrors,
  type DraftValues,
} from './draft';
import type { PendingCreation } from './financeCache';
import { editExpenseHref, expensesHref, newExpenseHref } from './hrefs';
import { EXPENSE_CATEGORY } from './labels';
import {
  byId,
  equalShares,
  exactState,
  amountText,
  formatMoney,
  moneyProblemMessage,
  parseMoney,
  type Currency,
} from './money';
import {
  ADDED_MESSAGE,
  ALREADY_ADDED_CHANGED_MESSAGE,
  ALREADY_ADDED_DELETED_MESSAGE,
  CANCEL_FULL_MESSAGE,
  CANNOT_READ_MARKERS_MESSAGE,
  CREATE_UNKNOWN_MESSAGE,
  describeFinanceError,
  NOT_SAVED_MESSAGE,
  SAVE_UNKNOWN_MESSAGE,
  SAVED_MESSAGE,
  MEMORY_ONLY_MESSAGE,
} from './messages';
import { ParticipantRow, type Candidate } from './ParticipantRows';
import { UncheckedNotice } from './UncheckedNotice';
import { useFinanceWrites, type UpdateOutcome } from './useFinanceWrites';
import { useMarkers } from './useMarkers';

const DISCARD_NEW = {
  title: 'Discard this expense?',
  description: 'What you typed will be lost.',
};
const DISCARD_EDIT = {
  title: 'Discard your changes?',
  description: 'The expense stays as it was.',
};

/** Back to where the dialog came from, or to the expenses when it was opened directly. */
export function leaveDialog(tripId: string) {
  if (router.canGoBack()) router.back();
  else router.replace(expensesHref(tripId));
}

/**
 * Who may be named: the current members who have an identity, and (editing) whoever is already on
 * the saved expense, former members included.
 */
export function candidates(
  summary: FinanceSummaryDto,
  prepared: PreparedMemberDto[] | null,
  base: ExpenseDto | null,
): Candidate[] {
  const known = new Map(
    summary.participants.flatMap((p) =>
      p.participantId === null ? [] : [[p.participantId, p] as const],
    ),
  );
  const current = new Map<string, string>();
  prepared?.forEach((m) => current.set(m.participantId, m.displayName));
  known.forEach((p: FinancePersonDto, id) => {
    if (p.currentMember) current.set(id, p.displayName);
    else current.delete(id);
  });
  const mine = summary.me.participantId ?? myPreparedId(summary, prepared);
  const list: Candidate[] = [...current].map(([id, name]) => ({
    id,
    name: id === mine ? `${name} (you)` : name,
    former: false,
  }));
  if (base) {
    for (const id of [base.payerParticipantId, ...base.shares.map((s) => s.participantId)]) {
      if (current.has(id) || list.some((c) => c.id === id)) continue;
      list.push({ id, name: known.get(id)?.displayName ?? 'Someone', former: true });
    }
  }
  return list;
}

function myPreparedId(summary: FinanceSummaryDto, prepared: PreparedMemberDto[] | null) {
  return prepared?.find((m) => m.userId === summary.me.userId)?.participantId ?? null;
}

type Notice = { tone: 'error' | 'info'; message: string };

type Props = {
  tripId: string;
  summary: FinanceSummaryDto;
  /** Null when the server did not say: the summary's identities are then used. */
  prepared: PreparedMemberDto[] | null;
  /** The history limit kept the server from preparing everybody. */
  limited: boolean;
  /** The expense being edited, as the dialog opened; null for a new one. */
  first: ExpenseDto | null;
  /** The expense as last read. */
  latest?: ExpenseDto;
  /** A read after opening no longer has it. */
  gone?: boolean;
  /** An unsettled creation (new expenses only). */
  pending?: PendingCreation | null;
  lost: boolean;
  onReload: () => void;
};

export function ExpenseForm({
  tripId,
  summary,
  prepared,
  limited,
  first,
  latest,
  gone = false,
  pending = null,
  lost,
  onReload,
}: Props) {
  const editing = first !== null;
  const userId = useAuth().user?.id ?? null;
  const toast = useToast();
  const writes = useFinanceWrites(tripId);
  const guard = useDiscardGuard(editing ? DISCARD_EDIT : DISCARD_NEW, {
    returnTo: editing ? editExpenseHref(tripId, first.id) : newExpenseHref(tripId),
  });
  const { setDirty, setSaving: setGuardSaving } = guard;

  const { orphans, unreadable } = useMarkers(userId, tripId, 'expense');
  /** An earlier submission of unknown result: settled before another is sent. */
  const unchecked = !editing && pending === null && orphans.length > 0;
  const everybody = candidates(summary, prepared, first);
  // The currency the amounts are typed in. It changes only when the user says so.
  const [money, setMoney] = useState<{ currency: Currency; digits: number }>(() => {
    const currency = first?.currency ?? pending?.input.currency ?? summary.currency;
    const digits =
      currency === summary.currency ? summary.minorUnitDigits : currency === 'JPY' ? 0 : 2;
    return { currency, digits };
  });
  /** What an edit is based on: its version is sent, and former members on it stay eligible. */
  const [base, setBase] = useState<ExpenseDto | null>(first);
  const [initial] = useState<DraftValues>(() => {
    if (first) return draftOf(first, money.digits);
    if (pending) return draftOfInput(pending.input, money.digits);
    const current = everybody.filter((c) => !c.former).map((c) => c.id);
    const mine = summary.me.participantId ?? myPreparedId(summary, prepared);
    const payer = mine && current.includes(mine) ? mine : '';
    return emptyDraft(formatIsoParts(todayParts(new Date())), payer, current);
  });
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** Both this form and someone else changed the money: nothing is mixed, the user chooses. */
  const [theirs, setTheirs] = useState<{ values: DraftValues; expense: ExpenseDto } | null>(null);
  /** A save without a clear answer, and no read since: only a read can tell. */
  const [unread, setUnread] = useState(false);
  const [missing, setMissing] = useState(false);
  /** A write found the trip gone. */
  const [writeLost, setWriteLost] = useState(false);
  const [calendar, setCalendar] = useState(false);
  const dateInput = useRef<TextInputInstance>(null);
  /** The calendar is about to go: keyboard users continue in the date field. */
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

  // On the saved expense as it is now: someone taken off it cannot come back if they have left.
  const people = candidates(summary, prepared, base);
  const eligible = new Set(people.map((p) => p.id));
  const shown = [
    ...people,
    // Still ticked or paying, but not allowed any more: shown so that they can be unticked.
    ...values.selected
      .filter((id) => !eligible.has(id))
      .map((id) => ({
        id,
        name: everybody.find((c) => c.id === id)?.name ?? 'Someone',
        former: true,
      })),
  ];

  // Opened while another instance's request was still on its way: if that one is settled, this
  // dialog must not turn into a second, editable copy of what was sent.
  const [watching] = useState(pending?.state === 'sending');
  useEffect(() => {
    if (watching && pending === null && !running.current) leaveDialog(tripId);
  }, [watching, pending, tripId]);

  /** The submission whose outcome is unknown: the form shows it and changes nothing. */
  const unsettled = !editing && pending !== null && !saving ? pending : null;
  const locked = unsettled !== null;
  const dirty = !done && !locked && JSON.stringify(values) !== JSON.stringify(initial);
  const busy = saving || (!editing && pending?.state === 'sending');
  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);
  useEffect(() => {
    setGuardSaving(saving);
  }, [saving, setGuardSaving]);

  const set = <K extends keyof DraftValues>(key: K, value: DraftValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({
      ...e,
      [key === 'selected' || key === 'exact' ? 'shares' : key]: undefined,
    }));
  };

  const total = parseMoney(values.amount, money.digits);
  const amountMinor = total.ok ? total.minor : null;
  const show = (minor: number) => formatMoney(minor, money.currency, money.digits);
  const preview =
    values.method === 'EQUAL' && amountMinor !== null
      ? equalShares(amountMinor, values.selected)
      : null;
  const exact = exactState(
    amountMinor,
    [...values.selected].sort(byId).map((id) => values.exact[id] ?? ''),
    money.digits,
  );
  const currencyMoved = money.currency !== summary.currency;
  const exactIncomplete = values.method === 'EXACT' && !exact.complete;
  const away = lost || writeLost;
  const blocked =
    currencyMoved ||
    theirs !== null ||
    unread ||
    missing ||
    gone ||
    away ||
    exactIncomplete ||
    unchecked;

  function finish(message: string, tone: 'success' | 'info' = 'success') {
    setDone(true);
    guard.bypassGuard();
    if (guard.navigation.isFocused()) leaveDialog(tripId);
    else if (guard.navigation.canGoBack()) guard.navigation.goBack();
    try {
      toast[tone](message, { id: `expense:${tripId}` });
    } catch {
      // A toast is a courtesy.
    }
  }

  /** Another version of the expense: untouched fields follow it, typed ones stay. */
  function take(next: ExpenseDto) {
    if (!base) return;
    const theirValues = draftOf(next, money.digits);
    const result = rebase(draftOf(base, money.digits), values, theirValues);
    setBase(next);
    setValues(result.values);
    setTheirs(result.moneyConflict ? { values: theirValues, expense: next } : null);
  }

  function settleUpdate(outcome: UpdateOutcome) {
    switch (outcome.kind) {
      case 'saved':
        finish(SAVED_MESSAGE);
        return;
      case 'conflict':
        if (outcome.latest) take(outcome.latest);
        else setUnread(true);
        setNotice({
          tone: 'error',
          message: 'Someone else changed this expense. Check what is shown before saving.',
        });
        return;
      case 'notSaved':
        take(outcome.latest);
        setNotice({ tone: 'error', message: NOT_SAVED_MESSAGE });
        return;
      case 'gone':
        setMissing(true);
        return;
      case 'unknown':
        setUnread(true);
        setNotice({ tone: 'error', message: SAVE_UNKNOWN_MESSAGE });
        return;
      case 'failed':
        setNotice({ tone: 'error', message: describeFinanceError(outcome.error) });
        return;
      case 'unavailable':
        setWriteLost(true);
        return;
    }
  }

  async function create(send: PendingCreation['input']) {
    const outcome = await writes.create(send);
    if (!mounted.current) return;
    switch (outcome.kind) {
      case 'created':
        if (outcome.changedSince) finish(ALREADY_ADDED_CHANGED_MESSAGE, 'info');
        else finish(ADDED_MESSAGE);
        return;
      case 'gone':
        finish(ALREADY_ADDED_DELETED_MESSAGE, 'info');
        return;
      case 'failed':
        setNotice({ tone: 'error', message: describeFinanceError(outcome.error) });
        return;
      case 'unavailable':
        setWriteLost(true);
        return;
      case 'unknown':
        if (outcome.full) setNotice({ tone: 'error', message: CANCEL_FULL_MESSAGE });
        return;
      // 'blocked' leaves the unsettled one, which the form then shows.
    }
  }

  async function run(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setNotice(null);
    setSaving(true);
    setGuardSaving(true);
    try {
      await work();
    } finally {
      running.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  function submit() {
    if (unsettled) {
      // The same key and the same body, exactly as sent.
      void run(() => create(unsettled.input));
      return;
    }
    if (blocked || busy || userId === null) return;
    const date = normalizeDateText(values.date);
    if (date !== values.date) setValues((v) => ({ ...v, date }));
    const built = buildInput({ ...values, date }, money.currency, money.digits, eligible);
    if (!built.ok) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    if (editing && base) {
      if (JSON.stringify(values) === JSON.stringify(draftOf(base, money.digits))) {
        finish(SAVED_MESSAGE);
        return;
      }
      void run(async () => {
        const outcome = await writes.update(base.id, { ...built.input, version: base.version });
        if (mounted.current) settleUpdate(outcome);
      });
      return;
    }
    // A new key for a new intention; it stays with this body until the server answers clearly.
    void run(() => create({ ...built.input, clientKey: newClientKey() }));
  }

  /** Deleted by somebody else: the form stays, so that what was typed can be copied. */
  const deleted = missing || gone;
  // A read newer than the version being edited, from a reload.
  const newer = editing && base && latest && latest.version > base.version ? latest : null;

  const close = () =>
    void guard.requestClose(() => {
      if (away) router.navigate('/');
      else leaveDialog(tripId);
    });

  const title = editing ? 'Edit expense' : 'Add expense';
  if (away) {
    return (
      <ModalSheet title={title} onClose={close}>
        <EmptyState
          title="Trip not found"
          description={TRIP_UNAVAILABLE_MESSAGE}
          action={<Button label="Back to My Trips" onPress={close} />}
        />
      </ModalSheet>
    );
  }

  const shareStatus =
    values.method === 'EXACT'
      ? amountMinor === null
        ? 'Enter the total first.'
        : exact.remaining === 0 && exact.complete
          ? 'All of it is assigned.'
          : (exact.remaining ?? 0) > 0
            ? `${show(exact.remaining as number)} left to assign.`
            : (exact.remaining ?? 0) < 0
              ? `${show(-(exact.remaining as number))} too much.`
              : 'Give everyone selected an amount.'
      : `${values.selected.length} ${values.selected.length === 1 ? 'person' : 'people'} selected.`;

  return (
    <ModalSheet
      title={title}
      onClose={close}
      closeDisabled={saving}
      dismissOnBackdrop={false}
      footer={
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
              label={locked ? 'Send again' : editing ? 'Save changes' : 'Save expense'}
              onPress={submit}
              loading={busy}
              // Not `disabled`: the focus may be on it when it stops being usable.
              inactive={!locked && blocked}
            />
          }
        />
      }
    >
      <View style={styles.form}>
        {deleted ? <Banner tone="error" message={deletedWhileEditing('expense')} /> : null}
        {locked ? <Banner tone="error" message={CREATE_UNKNOWN_MESSAGE} /> : null}
        {locked && unsettled.stored === false ? (
          <Banner tone="info" message={MEMORY_ONLY_MESSAGE} />
        ) : null}
        {!editing && !locked && unreadable ? (
          <Banner tone="info" message={CANNOT_READ_MARKERS_MESSAGE} />
        ) : null}
        {unchecked && !saving ? (
          <UncheckedNotice tripId={tripId} kind="expense" orphans={orphans} />
        ) : null}
        {notice && !deleted && (!locked || notice.message === CANCEL_FULL_MESSAGE) ? (
          <Banner tone={notice.tone} message={notice.message} />
        ) : null}
        {unread && !deleted ? (
          <Button
            label="Reload the expense"
            variant="secondary"
            onPress={() => {
              onReload();
              setUnread(false);
              setNotice(null);
            }}
          />
        ) : null}
        {newer && !deleted ? (
          <Banner
            tone="warning"
            message="Someone else changed this expense."
            compact
            announce
            action={<Button label="Show changes" variant="secondary" onPress={() => take(newer)} />}
          />
        ) : null}
        {limited && !locked ? (
          <Banner
            tone="info"
            message="This trip's expense history is full, so some members could not be prepared and can't be chosen."
          />
        ) : null}
        {currencyMoved && !locked ? (
          <Banner
            tone="error"
            message={`The trip's currency is now ${summary.currency}. Amounts here are in ${money.currency}.`}
            action={
              <Button
                label={`Switch to ${summary.currency} and check the amounts`}
                variant="secondary"
                onPress={() =>
                  setMoney({ currency: summary.currency, digits: summary.minorUnitDigits })
                }
              />
            }
          />
        ) : null}
        {theirs ? (
          <View style={styles.conflict} role="group" aria-label="Amount conflict">
            <Text variant="label">
              You both changed the amount, payer or split. Keep one version of all of them.
            </Text>
            <Text variant="caption">
              {`Theirs: ${show(theirs.expense.amountMinor)}, paid by ${
                shown.find((p) => p.id === theirs.expense.payerParticipantId)?.name ?? 'someone'
              }, split ${theirs.expense.splitMethod === 'EQUAL' ? 'equally' : 'by exact amounts'} between ${theirs.expense.shares.length}.`}
            </Text>
            <Button label="Keep my amounts" variant="secondary" onPress={() => setTheirs(null)} />
            <Button
              label="Use their amounts"
              variant="secondary"
              onPress={() => {
                setValues((v) => withTheirMoney(v, theirs.values));
                setTheirs(null);
              }}
            />
          </View>
        ) : null}

        <TextField
          label="Description"
          value={values.description}
          onChangeText={(text) => set('description', text)}
          maxLength={DESCRIPTION_MAX}
          editable={!locked && !busy}
          error={errors.description}
        />
        <TextField
          label={`Amount (${money.currency})`}
          value={values.amount}
          onChangeText={(text) => set('amount', text)}
          keyboardType="decimal-pad"
          inputMode="decimal"
          editable={!locked && !busy}
          error={
            errors.amount ??
            (values.amount && !total.ok ? moneyProblemMessage(total.problem, money.digits) : null)
          }
        />
        <View style={styles.field}>
          <Text variant="label">Category</Text>
          <ChipGroup
            label="Category"
            kind="choice"
            value={values.category}
            onChange={(category) => set('category', category)}
            disabled={locked || busy}
            options={EXPENSE_CATEGORIES.map((value) => ({
              value,
              label: EXPENSE_CATEGORY[value].label,
              icon: EXPENSE_CATEGORY[value].icon,
            }))}
          />
        </View>
        <DateField
          ref={dateInput}
          label="Date"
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
          // Any date: an expense may be from before or after the trip.
          <DatePickerPanel
            label="date"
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
        <View style={styles.field}>
          <Text variant="label">Paid by</Text>
          <ChipGroup
            label="Paid by"
            kind="choice"
            value={values.payer}
            onChange={(payer) => set('payer', payer)}
            disabled={locked || busy}
            options={shown.map((p) => ({
              value: p.id,
              label: p.former ? `${p.name} (former member)` : p.name,
            }))}
          />
          {errors.payer ? (
            <Text variant="caption" color="error" role="alert">
              {errors.payer}
            </Text>
          ) : null}
        </View>
        <View style={styles.field}>
          <Text variant="label">Split</Text>
          <ChipGroup
            label="Split method"
            kind="segmented"
            value={values.method}
            onChange={(method) => set('method', method)}
            disabled={locked || busy}
            options={[
              { value: 'EQUAL', label: 'Equally' },
              { value: 'EXACT', label: 'Exact amounts' },
            ]}
          />
        </View>
        <View style={styles.field} role="group" aria-label="Split between">
          <Text variant="label">Split between</Text>
          {shown.map((person) => {
            const checked = values.selected.includes(person.id);
            const share = preview?.get(person.id);
            const typed = values.exact[person.id] ?? '';
            const read = parseMoney(typed, money.digits);
            return (
              <ParticipantRow
                key={person.id}
                person={person}
                checked={checked}
                disabled={locked || busy}
                onToggle={() =>
                  set(
                    'selected',
                    checked
                      ? values.selected.filter((id) => id !== person.id)
                      : [...values.selected, person.id].sort(byId),
                  )
                }
                preview={checked && share !== undefined ? show(share) : null}
                amount={checked && values.method === 'EXACT' ? typed : null}
                amountPlaceholder={amountText(0, money.digits)}
                onAmount={(text) => set('exact', { ...values.exact, [person.id]: text })}
                amountError={
                  typed && !read.ok
                    ? read.problem === 'zero'
                      ? 'Use more than zero, or untick this person.'
                      : 'Not a valid amount.'
                    : null
                }
              />
            );
          })}
          <View role="status">
            {values.method === 'EXACT' && amountMinor !== null ? (
              <Text variant="label">{`Assigned ${show(exact.allocated)} of ${show(amountMinor)}.`}</Text>
            ) : null}
            <Text variant="caption" color={exactIncomplete ? 'error' : 'muted'}>
              {shareStatus}
            </Text>
          </View>
          {errors.shares ? (
            <Text variant="caption" color="error" role="alert">
              {errors.shares}
            </Text>
          ) : null}
        </View>
        <TextField
          label="Notes (optional)"
          value={values.notes}
          onChangeText={(text) => set('notes', text)}
          multiline
          maxLength={NOTES_MAX}
          editable={!locked && !busy}
          error={errors.notes}
        />
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.md },
  field: { gap: spacing.xs },
  conflict: { gap: spacing.sm },
});
