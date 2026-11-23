import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Platform, StyleSheet, View, type TextInputInstance } from 'react-native';

import { ApiError } from '@/api/client';
import type { CreateTripInput } from '@/api/trips';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { TextField } from '@/components/TextField';
import { spacing, useLayout } from '@/theme';

import { CountryField, type CountryValue } from './CountryField';
import { addDays, compareParts, normalizeDateText, parseIsoParts, type IsoParts } from './dates';
import { DatePickerPanel, DateField, MAX_DATE, MIN_DATE } from './DateField';
import {
  codePointLength,
  DESCRIPTION_MAX,
  mapServerFieldErrors,
  MAX_SPAN_DAYS,
  normalizeDescription,
  TRIP_FIELDS,
  validateField,
  validateTripForm,
  type TripField,
  type TripFormErrors,
  type TripFormValues,
} from './validation';

const FIX_FIELDS_MESSAGE = 'Check the highlighted fields and try again.';
/** The description counter only appears close to the limit. */
const COUNTER_FROM = 1800;

/** `lost`: the outcome is unknown; the form then offers `lostAction` next to the message. */
export type TripFormNotice = { kind: 'error' | 'lost'; message: string };
type Picker = 'start' | 'end' | null;

export type TripFormText = {
  name: string;
  destinationCity: string;
  startDate: string;
  endDate: string;
  description: string;
};

/** The values a form starts with. Read once, when the form mounts. */
export type TripFormInitial = { text: TripFormText; country: CountryValue };

const EMPTY: TripFormInitial = {
  text: { name: '', destinationCity: '', startDate: '', endDate: '', description: '' },
  country: { text: '', code: null },
};

type TripFormProps = {
  /** Starting values (default: an empty form). Later changes to this prop are ignored (see `latest`). */
  initial?: TripFormInitial;
  /**
   * The newest values known to come from the server (the edit form's verified trip). When it
   * arrives or changes, every field the user has NOT touched (still equal to the baseline) is set
   * to it, and it becomes the baseline of "modified". A field the user has typed in keeps what was
   * typed: typing is never reset. Only untouched fields follow, so this is simply "the latest
   * server state, except where the user has an opinion".
   */
  latest?: TripFormInitial;
  /** The primary button and Enter do nothing while true (e.g. the trip has not been verified yet). */
  submitBlocked?: boolean;
  /** Label of the primary button. */
  submitLabel: string;
  /** The primary button stays disabled until something differs from `initial`. */
  requireDirty?: boolean;
  /**
   * Sends the validated values. Resolves when it is done, including whatever the caller does next
   * (navigate); rejects with the failure. A 400 with field errors is shown on the fields, any
   * other failure goes through `noticeFor`. Never called again while a call is running.
   */
  onSubmit: (value: CreateTripInput) => Promise<void>;
  /** The message (and kind) for a failure that is not a validation answer. */
  noticeFor: (error: unknown) => TripFormNotice;
  /**
   * Offered next to a `lost` notice, so the user can find out what the server holds. It may
   * resolve with a new notice to show in place of the old one.
   */
  lostAction?: { label: string; onPress: () => void | Promise<TripFormNotice | void> };
  onCancel: () => void;
  /** Reports whether a request is running, so the screen can lock Back and the gestures. */
  onSavingChange?: (saving: boolean) => void;
  /** Reports whether anything differs from the starting values, so the screen can guard against losing it. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Lets the host place the two parts of the form: the fields (with the result banner) and the
   * buttons, e.g. a scrolling body and a fixed footer. All state stays in this component.
   * Without it the form lays both out in a card.
   */
  children?: (parts: TripFormParts) => ReactNode;
};

export type TripFormParts = {
  body: ReactNode;
  /** Cancel and the primary button. */
  footer: ReactNode;
  /** A request is running. */
  saving: boolean;
  /** Anything differs from the starting values. */
  dirty: boolean;
};

/** The selectable range of the end date: the start date up to 365 days later. */
function endRange(startIso: string): { min: IsoParts; max: IsoParts } {
  const start = parseIsoParts(startIso);
  if (!start || compareParts(start, MIN_DATE) < 0 || compareParts(start, MAX_DATE) > 0) {
    return { min: MIN_DATE, max: MAX_DATE };
  }
  const limit = addDays(start, MAX_SPAN_DAYS);
  return { min: start, max: compareParts(limit, MAX_DATE) > 0 ? MAX_DATE : limit };
}

/**
 * The trip form shared by "New trip" and "Edit trip": fields, validation, the date and country
 * pickers, the result notice and the buttons. What happens to a valid form is the caller's
 * business (`onSubmit`), so this component knows nothing about creating or updating.
 */
export function TripForm({
  initial,
  latest,
  submitBlocked = false,
  submitLabel,
  requireDirty = false,
  onSubmit,
  noticeFor,
  lostAction,
  onCancel,
  onSavingChange,
  onDirtyChange,
  children,
}: TripFormProps) {
  const { isWide } = useLayout();
  // Read when the request finishes, to see whether this form is still on screen.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Taken once: a refetch behind this form must not reset what the user is typing.
  const [baseline, setBaseline] = useState<TripFormInitial>(() => initial ?? EMPTY);
  const [text, setText] = useState<TripFormText>(baseline.text);
  const [country, setCountry] = useState<CountryValue>(baseline.country);
  const [errors, setErrors] = useState<TripFormErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<TripFormNotice | null>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [saving, setSaving] = useState(false);
  const [acting, setActing] = useState(false);
  const submitting = useRef(false);
  const actingNow = useRef(false);
  const [rebasedOn, setRebasedOn] = useState<TripFormInitial | undefined>(undefined);
  const inputs = useRef<Partial<Record<TripField, TextInputInstance | null>>>({});

  // Adjusting state while rendering: fields the user has not touched follow the latest server
  // values; typed fields stay as they are (see `latest`).
  if (latest && latest !== rebasedOn) {
    setRebasedOn(latest);
    const nextText = { ...text };
    (Object.keys(text) as (keyof TripFormText)[]).forEach((k) => {
      if (text[k] === baseline.text[k]) nextText[k] = latest.text[k];
    });
    setText(nextText);
    if (country.text === baseline.country.text && country.code === baseline.country.code) {
      setCountry(latest.country);
    }
    setBaseline(latest);
  }

  const values: TripFormValues = {
    ...text,
    destinationCountry: country.code,
  };

  const dirty =
    (Object.keys(text) as (keyof TripFormText)[]).some((k) => text[k] !== baseline.text[k]) ||
    country.text !== baseline.country.text ||
    country.code !== baseline.country.code;
  /** One rule for the button and for Enter: both go through `submit`, which checks it. */
  const canSubmit = !submitBlocked && !acting && !saving && !(requireDirty && !dirty);

  const setError = (field: TripField, message: string | null) =>
    setErrors((current) => {
      const next = { ...current };
      if (message) next[field] = message;
      else delete next[field];
      return next;
    });

  function focusFirstError(found: TripFormErrors) {
    const first = TRIP_FIELDS.find((field) => found[field]);
    if (first) inputs.current[first]?.focus();
  }

  function edit(field: Exclude<TripField, 'destinationCountry'>, value: string) {
    const nextText = { ...text, [field]: value };
    setText(nextText);
    setError(field, null);
    // The end date's rules depend on the start date: keep its message in step once errors show.
    if (field === 'startDate' && submitted && nextText.endDate) {
      setError('endDate', validateField('endDate', { ...values, ...nextText }));
    }
  }

  function leaveField(field: TripField) {
    if (submitted) setError(field, validateField(field, values));
  }

  /** On leaving a date field: tidy a recognisable form into YYYY-MM-DD, then check it strictly. */
  function leaveDate(field: 'startDate' | 'endDate') {
    const next = normalizeDateText(text[field]);
    if (next !== text[field]) setText((current) => ({ ...current, [field]: next }));
    if (submitted || next.trim())
      setError(field, validateField(field, { ...values, [field]: next }));
  }

  function focusField(field: TripField) {
    inputs.current[field]?.focus();
  }

  function togglePicker(which: 'start' | 'end') {
    Keyboard.dismiss();
    setPicker((current) => (current === which ? null : which));
  }

  function closePicker(which: 'start' | 'end') {
    setPicker(null);
    // Keyboard users continue where they were; on phones this would only raise the keyboard.
    if (Platform.OS === 'web') inputs.current[which === 'start' ? 'startDate' : 'endDate']?.focus();
  }

  function selectDate(which: 'start' | 'end', iso: string) {
    edit(which === 'start' ? 'startDate' : 'endDate', iso);
    closePicker(which);
  }

  /**
   * The single submit path: the button and the Enter key both call it. It refuses when a request or
   * "Reload trip" is running, when the form is blocked, and (edit) when nothing was changed.
   */
  async function submit() {
    if (submitting.current || actingNow.current || !canSubmit) return;
    setSubmitted(true);
    setNotice(null);
    // Shorthand dates ("2027-3-5", "20270305") become YYYY-MM-DD before they are checked.
    const nextText = {
      ...text,
      startDate: normalizeDateText(text.startDate),
      endDate: normalizeDateText(text.endDate),
    };
    setText(nextText);
    const result = validateTripForm({ ...nextText, destinationCountry: country.code });
    setErrors(result.errors);
    if (!result.value) {
      focusFirstError(result.errors);
      return;
    }

    submitting.current = true;
    setSaving(true);
    onSavingChange?.(true);
    try {
      // The request outlives this form if the user leaves; whoever handles the result checks that
      // this is still the right screen (and account) before acting on it.
      await onSubmit(result.value);
    } catch (error) {
      if (mounted.current) handleFailure(error);
    } finally {
      submitting.current = false;
      if (mounted.current) setSaving(false);
      onSavingChange?.(false);
    }
  }

  async function runLostAction() {
    if (!lostAction || actingNow.current || submitting.current || saving) return;
    actingNow.current = true;
    setActing(true);
    try {
      const next = await lostAction.onPress();
      if (next && mounted.current) setNotice(next);
    } finally {
      actingNow.current = false;
      if (mounted.current) setActing(false);
    }
  }

  function handleFailure(error: unknown) {
    if (error instanceof ApiError && error.status === 400) {
      const { errors: fieldErrors, other } = mapServerFieldErrors(error.fieldErrors);
      setErrors(fieldErrors);
      focusFirstError(fieldErrors);
      const hasFieldErrors = Object.keys(fieldErrors).length > 0;
      setNotice({
        kind: 'error',
        message:
          other[0] ?? (hasFieldErrors ? FIX_FIELDS_MESSAGE : (error.detail ?? FIX_FIELDS_MESSAGE)),
      });
      return;
    }
    setNotice(noticeFor(error));
  }

  const descriptionLength = codePointLength(normalizeDescription(text.description));
  const rowStyle = [styles.row, isWide ? styles.rowWide : null];
  // flex: 1 only side by side; in a column it would collapse the cell to zero height.
  const cellStyle = isWide ? styles.cellWide : undefined;
  const range = picker === 'end' ? endRange(text.startDate) : { min: MIN_DATE, max: MAX_DATE };
  const startParts = parseIsoParts(text.startDate);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const body = (
    <View style={styles.body}>
      <TextField
        ref={(node) => {
          inputs.current.name = node;
        }}
        label="Trip name"
        value={text.name}
        onChangeText={(v) => edit('name', v)}
        onBlur={() => leaveField('name')}
        error={errors.name}
        placeholder="e.g. Spring in Lisbon"
        autoCapitalize="sentences"
        returnKeyType="next"
        submitBehavior="submit"
        blurOnSubmit={false} // react-native-web has no submitBehavior yet
        onSubmitEditing={() => focusField('destinationCity')}
        editable={!saving}
      />

      <View style={rowStyle}>
        <View style={cellStyle}>
          <TextField
            ref={(node) => {
              inputs.current.destinationCity = node;
            }}
            label="Destination city"
            value={text.destinationCity}
            onChangeText={(v) => edit('destinationCity', v)}
            onBlur={() => leaveField('destinationCity')}
            error={errors.destinationCity}
            placeholder="e.g. Lisbon"
            autoCapitalize="words"
            returnKeyType="next"
            submitBehavior="submit"
            blurOnSubmit={false} // react-native-web has no submitBehavior yet
            onSubmitEditing={() => focusField('destinationCountry')}
            editable={!saving}
          />
        </View>
        <View style={cellStyle}>
          <CountryField
            ref={(node) => {
              inputs.current.destinationCountry = node;
            }}
            value={country}
            onChange={(next) => {
              setCountry(next);
              setError('destinationCountry', null);
            }}
            onBlur={() => leaveField('destinationCountry')}
            onAdvance={() => focusField('startDate')}
            error={errors.destinationCountry}
            editable={!saving}
          />
        </View>
      </View>

      <View style={rowStyle}>
        <View style={cellStyle}>
          <DateField
            ref={(node) => {
              inputs.current.startDate = node;
            }}
            label="Start date"
            value={text.startDate}
            onChange={(v) => edit('startDate', v)}
            onBlur={() => leaveDate('startDate')}
            onSubmitEditing={() => focusField('endDate')}
            error={errors.startDate}
            editable={!saving}
            calendarOpen={picker === 'start'}
            onToggleCalendar={() => togglePicker('start')}
          />
        </View>
        <View style={cellStyle}>
          <DateField
            ref={(node) => {
              inputs.current.endDate = node;
            }}
            label="End date"
            value={text.endDate}
            onChange={(v) => edit('endDate', v)}
            onBlur={() => leaveDate('endDate')}
            // Web: Enter in the last single-line field submits, through the same `submit` as the
            // button (so it cannot do what the button would refuse). Elsewhere it moves on to the
            // description, which is multiline (Enter there is a line break) and has only the button.
            onSubmitEditing={() =>
              Platform.OS === 'web' ? void submit() : focusField('description')
            }
            error={errors.endDate}
            editable={!saving}
            calendarOpen={picker === 'end'}
            onToggleCalendar={() => togglePicker('end')}
          />
        </View>
      </View>

      {picker ? (
        <DatePickerPanel
          // A fresh panel per field: month, focus and selection start over.
          key={picker}
          label={picker === 'start' ? 'start date' : 'end date'}
          value={picker === 'start' ? text.startDate : text.endDate}
          min={range.min}
          max={range.max}
          openAt={picker === 'end' ? startParts : null}
          onSelect={(iso) => selectDate(picker, iso)}
          onClose={() => closePicker(picker)}
        />
      ) : null}

      <TextField
        ref={(node) => {
          inputs.current.description = node;
        }}
        label="Description (optional)"
        value={text.description}
        onChangeText={(v) => edit('description', v)}
        onBlur={() => leaveField('description')}
        error={errors.description}
        placeholder="What is this trip about?"
        multiline
        autoCapitalize="sentences"
        editable={!saving}
        counter={
          descriptionLength >= COUNTER_FROM
            ? `${descriptionLength} / ${DESCRIPTION_MAX}`
            : undefined
        }
        counterInvalid={descriptionLength > DESCRIPTION_MAX}
      />
    </View>
  );

  // The notice sits with the buttons, so a result is visible however far the fields are scrolled.
  const footer = (
    <View style={styles.footer}>
      {notice ? (
        <View style={styles.notice}>
          <Banner tone="error" message={notice.message} />
          {notice.kind === 'lost' && lostAction ? (
            <Button
              label={lostAction.label}
              variant="secondary"
              onPress={() => void runLostAction()}
              loading={acting}
              disabled={saving}
            />
          ) : null}
        </View>
      ) : null}
      <View style={[styles.actions, isWide && styles.actionsWide]}>
        <View style={isWide ? styles.actionWide : styles.action}>
          <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={saving} />
        </View>
        <View style={isWide ? styles.actionWide : styles.action}>
          <Button
            label={submitLabel}
            onPress={() => void submit()}
            loading={saving}
            disabled={submitBlocked || (requireDirty && !dirty) || acting}
          />
        </View>
      </View>
    </View>
  );

  if (children) return <>{children({ body, footer, saving, dirty })}</>;
  return (
    <Card style={styles.card}>
      {body}
      {footer}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.xl, gap: spacing.lg, overflow: 'visible' },
  row: { gap: spacing.lg },
  rowWide: { flexDirection: 'row', alignItems: 'flex-start' },
  cellWide: { flex: 1, minWidth: 0 },
  body: { gap: spacing.lg },
  notice: { gap: spacing.md },
  footer: { gap: spacing.md },
  actions: { flexDirection: 'row', gap: spacing.md },
  actionsWide: { justifyContent: 'flex-end' },
  action: { flex: 1 },
  actionWide: { minWidth: 140 },
});
