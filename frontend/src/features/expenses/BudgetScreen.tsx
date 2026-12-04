import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import type { FinanceSummaryDto, SettingsValues } from '@/api/finance';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { ModalSheet } from '@/components/ModalSheet';
import { useCoverTabBar } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { spacing, useLayout } from '@/theme';

import { leaveDialog } from './ExpenseForm';
import { budgetHref } from './hrefs';
import { amountText, CURRENCY_NAME, formatMoney, moneyProblemMessage, parseMoney } from './money';
import {
  BUDGET_REMOVE_DESCRIPTION,
  BUDGET_REMOVE_TITLE,
  BUDGET_REMOVE_UNKNOWN_MESSAGE,
  BUDGET_REMOVED_MESSAGE,
  BUDGET_SAVED_MESSAGE,
  BUDGET_UNKNOWN_MESSAGE,
  describeFinanceError,
  SETTINGS_STALE_MESSAGE,
} from './messages';
import { SettingsDialog } from './SettingsDialog';
import { useFinanceWrites } from './useFinanceWrites';

/** What the field starts with, in the currency it is typed in. */
const startOf = (summary: FinanceSummaryDto) => {
  const text =
    summary.budgetMinor === null ? '' : amountText(summary.budgetMinor, summary.minorUnitDigits);
  return { currency: summary.currency, budget: summary.budgetMinor, prefill: text, text };
};

function BudgetForm({
  tripId,
  summary,
  lost: readLost,
}: {
  tripId: string;
  summary: FinanceSummaryDto;
  lost: boolean;
}) {
  const toast = useToast();
  const { isWide } = useLayout();
  const { confirm } = useAlert();
  /** A write found the trip gone. */
  const [writeLost, setWriteLost] = useState(false);
  const lost = readLost || writeLost;
  const writes = useFinanceWrites(tripId);
  const guard = useDiscardGuard(
    { title: 'Discard your changes?', description: 'The budget stays as it was.' },
    { returnTo: budgetHref(tripId) },
  );
  const { setDirty, setSaving: setGuardSaving } = guard;
  const [opened] = useState(summary.budgetMinor);
  const [form, setForm] = useState(() => startOf(summary));
  /**
   * What the form is based on (`form.currency`, `form.budget`) is what a save expects the server to
   * have. A change read in the background only offers itself; it is taken when the user asks or
   * after a refusal. Whoever cannot change anything simply sees the current values.
   */
  const [follow, setFollow] = useState(false);
  const newer = form.currency !== summary.currency || form.budget !== summary.budgetMinor;
  if (newer && (follow || !summary.canManageSettings)) {
    const start = startOf(summary);
    // An amount typed in one currency is never read as another. And a field nobody has typed in
    // follows the budget: an old amount left in it would be one press away from putting it back.
    const keep = form.currency === summary.currency && form.text !== form.prefill;
    setFollow(false);
    setForm(keep ? { ...start, text: form.text } : start);
  }
  const [saving, setSaving] = useState<'save' | 'remove' | null>(null);
  const [done, setDone] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const { canManageSettings } = summary;
  const { currency, budget: budgetMinor } = form;
  const digits =
    currency === summary.currency ? summary.minorUnitDigits : currency === 'JPY' ? 0 : 2;
  const money = (minor: number) => formatMoney(minor, currency, digits);
  const parsed = parseMoney(form.text, digits);
  const ready = parsed.ok && parsed.minor !== budgetMinor;
  const dirty = !done && canManageSettings && form.text.trim() !== form.prefill;
  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);
  useEffect(() => {
    setGuardSaving(saving !== null);
  }, [saving, setGuardSaving]);

  const close = () =>
    void guard.requestClose(() => {
      if (lost) router.navigate('/');
      else leaveDialog(tripId);
    });

  /** The currency goes back exactly as the server has it: this dialog never changes it. */
  async function send(wanted: number | null, seen: SettingsValues) {
    const removing = wanted === null;
    setNotice(null);
    setSaving(removing ? 'remove' : 'save');
    setGuardSaving(true);
    const outcome = await writes.settings(
      { currency: seen.currency, budgetMinor: wanted },
      { currency: seen.currency, budgetMinor: seen.budgetMinor },
    );
    if (!mounted.current) return;
    setSaving(null);
    if (outcome.kind === 'saved') {
      setDone(true);
      guard.bypassGuard();
      if (guard.navigation.isFocused()) leaveDialog(tripId);
      toast.success(removing ? BUDGET_REMOVED_MESSAGE : BUDGET_SAVED_MESSAGE, {
        id: `budget:${tripId}`,
      });
    } else if (outcome.kind === 'unavailable') {
      setWriteLost(true);
    } else if (outcome.kind === 'failed') {
      setNotice(describeFinanceError(outcome.error));
    } else if (outcome.kind === 'stale') {
      setFollow(true);
      setNotice(SETTINGS_STALE_MESSAGE);
    } else if (outcome.kind === 'unknown' || outcome.kind === 'notSaved') {
      setNotice(removing ? BUDGET_REMOVE_UNKNOWN_MESSAGE : BUDGET_UNKNOWN_MESSAGE);
    }
  }

  async function save() {
    if (!ready || !parsed.ok || !canManageSettings || running.current) return;
    running.current = true;
    try {
      await send(parsed.minor, { currency, budgetMinor });
    } finally {
      running.current = false;
    }
  }

  async function remove() {
    if (running.current) return;
    running.current = true;
    try {
      // What the question is about, whatever is read while it is open.
      const asked = { currency, budgetMinor };
      const yes = await confirm({
        variant: 'danger',
        title: BUDGET_REMOVE_TITLE,
        description: BUDGET_REMOVE_DESCRIPTION,
        confirmLabel: 'Remove budget',
        cancelLabel: 'Keep budget',
        defaultFocus: 'cancel',
      });
      if (yes && mounted.current) await send(null, asked);
    } finally {
      running.current = false;
    }
  }

  const fixed = !canManageSettings;
  const actions = (
    <FormActions
      cancel={
        <Button label="Cancel" variant="secondary" onPress={close} inactive={saving !== null} />
      }
      primary={
        <Button
          label="Save budget"
          onPress={() => void save()}
          loading={saving === 'save'}
          inactive={!ready || saving === 'remove'}
        />
      }
    />
  );
  const removeCell =
    budgetMinor !== null ? (
      <View style={styles.remove}>
        <Button
          label="Remove budget"
          variant="ghost"
          tone="danger"
          onPress={() => void remove()}
          loading={saving === 'remove'}
          inactive={saving === 'save'}
        />
      </View>
    ) : null;
  return (
    <ModalSheet
      title={fixed ? 'Trip budget' : opened === null ? 'Set budget' : 'Edit budget'}
      onClose={close}
      closeDisabled={saving !== null}
      compactFooter
      footer={
        fixed || lost ? (
          <Button label="Close" variant="secondary" onPress={close} />
        ) : (
          // Wide: Remove at the left of the footer. Narrow: it ends the body, above the footer.
          <View style={isWide && styles.footerWide}>
            {isWide ? removeCell : null}
            <View style={isWide && styles.actionsWide}>{actions}</View>
          </View>
        )
      }
    >
      <View style={styles.body}>
        {notice ? <Banner tone="error" message={notice} /> : null}
        {newer && !follow && !done && saving === null && !lost && !fixed ? (
          <Banner
            tone="warning"
            message="The trip's currency or budget changed while this was open."
            compact
            announce
            action={
              <Button
                label="Show current values"
                variant="secondary"
                onPress={() => setFollow(true)}
              />
            }
          />
        ) : null}
        {lost ? (
          <EmptyState title="Trip not found" description={TRIP_UNAVAILABLE_MESSAGE} />
        ) : fixed ? (
          <>
            <Text variant="heading">
              {budgetMinor === null ? 'No trip budget' : money(budgetMinor)}
            </Text>
            <Text color="muted">Only the trip owner can change the budget.</Text>
          </>
        ) : (
          <>
            <Text color="muted">
              Set a total trip budget. Recorded payments don’t count towards it.
            </Text>
            {budgetMinor !== opened && !done && saving === null ? (
              <Banner
                tone="info"
                message={
                  budgetMinor === null
                    ? 'The budget was removed meanwhile.'
                    : `The budget is now ${money(budgetMinor)}. Saving replaces it.`
                }
              />
            ) : null}
            <TextField
              label={`Budget amount (${currency})`}
              value={form.text}
              onChangeText={(text) => setForm({ ...form, text })}
              keyboardType="decimal-pad"
              inputMode="decimal"
              editable={saving === null}
              onSubmitEditing={() => void save()}
              error={form.text && !parsed.ok ? moneyProblemMessage(parsed.problem, digits) : null}
            />
            <Text variant="caption" color="muted">
              {`Currency: ${currency} · ${CURRENCY_NAME[currency]}`}
            </Text>
            {isWide ? null : removeCell}
          </>
        )}
      </View>
    </ModalSheet>
  );
}

/** The budget dialog, over the trip's page. Only the owner changes it. */
export function BudgetScreen() {
  useCoverTabBar();
  return (
    <SettingsDialog
      title="Trip budget"
      loadingTitle="Loading budget"
      errorTitle="Could not load the budget"
    >
      {(tripId, summary, lost) => <BudgetForm tripId={tripId} summary={summary} lost={lost} />}
    </SettingsDialog>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.sm },
  footerWide: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  actionsWide: { flex: 1 },
  remove: { alignItems: 'flex-start' },
});
