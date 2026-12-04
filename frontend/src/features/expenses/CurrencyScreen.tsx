import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import type { FinanceSummaryDto } from '@/api/finance';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { ModalSheet } from '@/components/ModalSheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { spacing } from '@/theme';

import { leaveDialog } from './ExpenseForm';
import { currencyHref } from './hrefs';
import {
  CURRENCIES,
  CURRENCY_NAME,
  formatMoney,
  moneyProblemMessage,
  parseMoney,
  type Currency,
} from './money';
import {
  CURRENCY_SAVED_MESSAGE,
  describeFinanceError,
  SETTINGS_STALE_MESSAGE,
  SETTINGS_UNKNOWN_MESSAGE,
} from './messages';
import { SettingsDialog } from './SettingsDialog';
import { useFinanceWrites } from './useFinanceWrites';

const digitsOf = (currency: Currency) => (currency === 'JPY' ? 0 : 2);

/** What becomes of a budget when the currency changes: never the old number in the new money. */
type BudgetChoice = 'none' | 'clear' | 'replace';

function CurrencyForm({
  tripId,
  summary,
  lost: readLost,
}: {
  tripId: string;
  summary: FinanceSummaryDto;
  lost: boolean;
}) {
  const toast = useToast();
  /** A write found the trip gone. */
  const [writeLost, setWriteLost] = useState(false);
  const lost = readLost || writeLost;
  const writes = useFinanceWrites(tripId);
  const guard = useDiscardGuard(
    { title: 'Discard your choice?', description: 'The currency stays as it was.' },
    { returnTo: currencyHref(tripId) },
  );
  const { setDirty, setSaving: setGuardSaving } = guard;
  const [chosen, setChosen] = useState<Currency>(summary.currency);
  const [choice, setChoice] = useState<BudgetChoice>('none');
  const [replacement, setReplacement] = useState('');
  const [saving, setSaving] = useState(false);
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

  /**
   * What the choice is made against, and what a save expects the server to have. A change read in
   * the background only offers itself; it is taken when the user asks or after a refusal.
   */
  const [seen, setSeen] = useState(summary);
  const [follow, setFollow] = useState(false);
  const fixed = summary.currencyLocked || !summary.canManageSettings;
  const newer = seen.currency !== summary.currency || seen.budgetMinor !== summary.budgetMinor;
  if (newer && (follow || fixed)) {
    setFollow(false);
    setSeen(summary);
    if (chosen === seen.currency) setChosen(summary.currency);
  }

  const changed = chosen !== seen.currency;
  const hasBudget = seen.budgetMinor !== null;
  const parsed = parseMoney(replacement, digitsOf(chosen));
  const ready =
    changed && (!hasBudget || choice === 'clear' || (choice === 'replace' && parsed.ok));
  // A choice that can no longer be made is nothing to discard.
  const dirty = !done && changed && !summary.currencyLocked && summary.canManageSettings;
  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);
  useEffect(() => {
    setGuardSaving(saving);
  }, [saving, setGuardSaving]);

  const close = () =>
    void guard.requestClose(() => {
      if (lost) router.navigate('/');
      else leaveDialog(tripId);
    });

  async function save() {
    if (!ready || running.current || summary.currencyLocked) return;
    running.current = true;
    setNotice(null);
    setSaving(true);
    setGuardSaving(true);
    try {
      const budgetMinor = hasBudget && choice === 'replace' && parsed.ok ? parsed.minor : null;
      const outcome = await writes.settings(
        { currency: chosen, budgetMinor },
        { currency: seen.currency, budgetMinor: seen.budgetMinor },
      );
      if (!mounted.current) return;
      if (outcome.kind === 'saved') {
        setDone(true);
        guard.bypassGuard();
        if (guard.navigation.isFocused()) leaveDialog(tripId);
        toast.success(CURRENCY_SAVED_MESSAGE, { id: `currency:${tripId}` });
      } else if (outcome.kind === 'unavailable') {
        setWriteLost(true);
      } else if (outcome.kind === 'failed') {
        setNotice(describeFinanceError(outcome.error));
      } else if (outcome.kind === 'stale') {
        setFollow(true);
        setNotice(SETTINGS_STALE_MESSAGE);
      } else if (outcome.kind === 'unknown' || outcome.kind === 'notSaved') {
        setNotice(SETTINGS_UNKNOWN_MESSAGE);
      }
    } finally {
      running.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return (
    <ModalSheet
      title="Trip currency"
      onClose={close}
      closeDisabled={saving}
      footer={
        fixed || lost ? (
          <Button label="Close" variant="secondary" onPress={close} />
        ) : (
          <FormActions
            cancel={<Button label="Cancel" variant="secondary" onPress={close} inactive={saving} />}
            primary={
              <Button
                label="Save currency"
                onPress={() => void save()}
                loading={saving}
                inactive={!ready}
              />
            }
          />
        )
      }
    >
      <View style={styles.body}>
        {notice ? <Banner tone="error" message={notice} /> : null}
        {newer && !follow && !done && !saving && !lost && !fixed ? (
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
            <Text variant="heading">{`${summary.currency} · ${CURRENCY_NAME[summary.currency]}`}</Text>
            <Text color="muted">
              {summary.currencyLocked
                ? 'The currency is permanent once the trip has had an expense or a recorded payment, even a deleted one.'
                : 'Only the trip owner can change the currency.'}
            </Text>
          </>
        ) : (
          <>
            <Text color="muted">
              Choose before the first expense: from then on the currency can’t be changed, even if
              that expense is deleted.
            </Text>
            <ChipGroup
              label="Currency"
              kind="choice"
              value={chosen}
              onChange={(currency) => {
                setChosen(currency);
                setChoice('none');
                setReplacement('');
              }}
              disabled={saving}
              options={CURRENCIES.map((code) => ({
                value: code,
                label: code,
                accessibilityLabel: `${code}, ${CURRENCY_NAME[code]}`,
              }))}
            />
            <Text variant="caption" color="muted">
              {`${chosen}: ${CURRENCY_NAME[chosen]}`}
            </Text>
            {changed && seen.budgetMinor !== null ? (
              <View style={styles.budget} role="group" aria-label="Budget">
                <Text variant="label">
                  {`The trip has a budget of ${formatMoney(seen.budgetMinor, seen.currency, seen.minorUnitDigits)}. It is not converted.`}
                </Text>
                <ChipGroup
                  label="What happens to the budget"
                  kind="choice"
                  value={choice}
                  onChange={setChoice}
                  disabled={saving}
                  options={[
                    { value: 'clear', label: 'Clear the budget' },
                    { value: 'replace', label: `Set one in ${chosen}` },
                  ]}
                />
                {choice === 'replace' ? (
                  <TextField
                    label={`New budget (${chosen})`}
                    value={replacement}
                    onChangeText={setReplacement}
                    keyboardType="decimal-pad"
                    inputMode="decimal"
                    error={
                      replacement && !parsed.ok
                        ? moneyProblemMessage(parsed.problem, digitsOf(chosen))
                        : null
                    }
                  />
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </View>
    </ModalSheet>
  );
}

/** The currency dialog, over the trip's page. Owner only, and only before the first expense. */
export function CurrencyScreen() {
  return (
    <SettingsDialog
      title="Trip currency"
      loadingTitle="Loading currency"
      errorTitle="Could not load the currency"
    >
      {(tripId, summary, lost) => <CurrencyForm tripId={tripId} summary={summary} lost={lost} />}
    </SettingsDialog>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
  budget: { gap: spacing.sm },
});
