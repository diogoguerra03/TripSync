import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Platform, StyleSheet, View, type TextInputInstance } from 'react-native';

import { ApiError } from '@/api/client';
import { describeError, isUncertainOutcome, UNCERTAIN_OUTCOME_MESSAGE } from '@/api/describeError';
import type { TripDto } from '@/api/trips';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { spacing, useLayout } from '@/theme';

import { CountryField, type CountryValue } from './CountryField';
import { addDays, compareParts, normalizeDateText, parseIsoParts, type IsoParts } from './dates';
import { DatePickerPanel, DateField, MAX_DATE, MIN_DATE } from './DateField';
import { useCreateTrip } from './useCreateTrip';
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

export const LOST_RESPONSE_MESSAGE = UNCERTAIN_OUTCOME_MESSAGE;
const ACCOUNT_CHANGED_MESSAGE =
  'The signed-in account changed while saving. Check My Trips before trying again.';
const FIX_FIELDS_MESSAGE = 'Check the highlighted fields and try again.';
/** The description counter only appears close to the limit. */
const COUNTER_FROM = 1800;

type Notice = { kind: 'error' | 'lost'; message: string };
type Picker = 'start' | 'end' | null;

type TextValues = {
  name: string;
  destinationCity: string;
  startDate: string;
  endDate: string;
  description: string;
};

type NewTripFormProps = {
  onCancel: () => void;
  /**
   * Called once, when the trip was created and the user is still on this form (same account, form
   * still mounted). Not called when the user left or the account changed meanwhile.
   */
  onCreated: (trip: TripDto) => void;
  /** Offered after a lost response, so the user can check whether the trip exists. */
  onViewTrips: () => void;
  /** Reports whether a create request is running, so the screen can lock Back and the gestures. */
  onSavingChange?: (saving: boolean) => void;
  /** Reports whether anything has been typed or chosen, so the screen can guard against losing it. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Lets the host place the two parts of the form: the fields (with the result banner) and the
   * buttons, e.g. a scrolling body and a fixed footer. All state stays in this component.
   * Without it the form lays both out in a card.
   */
  children?: (parts: NewTripFormParts) => ReactNode;
};

export type NewTripFormParts = {
  body: ReactNode;
  /** Cancel and Create trip. */
  footer: ReactNode;
  /** A request is running. */
  saving: boolean;
  /** Anything has been typed or chosen yet. */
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

export function NewTripForm({
  onCancel,
  onCreated,
  onViewTrips,
  onSavingChange,
  onDirtyChange,
  children,
}: NewTripFormProps) {
  const { isWide } = useLayout();
  const createTrip = useCreateTrip();
  const userId = useAuth().user?.id ?? null;
  // Read when the request finishes, to see whether this is still the form (and account) it started in.
  const mounted = useRef(true);
  const currentUserId = useRef(userId);
  useEffect(() => {
    currentUserId.current = userId;
  }, [userId]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [text, setText] = useState<TextValues>({
    name: '',
    destinationCity: '',
    startDate: '',
    endDate: '',
    description: '',
  });
  const [country, setCountry] = useState<CountryValue>({ text: '', code: null });
  const [errors, setErrors] = useState<TripFormErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const submitting = useRef(false);
  const inputs = useRef<Partial<Record<TripField, TextInputInstance | null>>>({});

  const values: TripFormValues = {
    ...text,
    destinationCountry: country.code,
  };
  const saving = createTrip.isPending;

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

  async function submit() {
    if (submitting.current || saving) return;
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
    const startedFor = userId;
    onSavingChange?.(true);
    try {
      const trip = await createTrip.mutateAsync(result.value);
      onSavingChange?.(false);
      // The request outlives this form if the user leaves; only a form still on screen, for the
      // account that started the request, reports the result (and so navigates).
      if (!mounted.current) return;
      if (currentUserId.current !== startedFor) {
        setNotice({ kind: 'lost', message: ACCOUNT_CHANGED_MESSAGE });
        return;
      }
      onCreated(trip);
    } catch (error) {
      if (mounted.current) handleFailure(error);
    } finally {
      submitting.current = false;
      onSavingChange?.(false);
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
    // The request may have reached the server even though no usable answer came back (see
    // isUncertainOutcome): never retry on the user's behalf, one message, and a way to look first.
    if (isUncertainOutcome(error)) {
      setNotice({ kind: 'lost', message: UNCERTAIN_OUTCOME_MESSAGE });
      return;
    }
    setNotice({ kind: 'error', message: describeError(error) });
  }

  const descriptionLength = codePointLength(normalizeDescription(text.description));
  const rowStyle = [styles.row, isWide ? styles.rowWide : null];
  // flex: 1 only side by side; in a column it would collapse the cell to zero height.
  const cellStyle = isWide ? styles.cellWide : undefined;
  const range = picker === 'end' ? endRange(text.startDate) : { min: MIN_DATE, max: MAX_DATE };
  const startParts = parseIsoParts(text.startDate);

  const dirty = Object.values(text).some((v) => v !== '') || country.text !== '';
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
            // Web: Enter in the last single-line field submits. Elsewhere it moves on to the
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
          {notice.kind === 'lost' ? (
            <Button label="View My Trips" variant="secondary" onPress={onViewTrips} />
          ) : null}
        </View>
      ) : null}
      <View style={[styles.actions, isWide && styles.actionsWide]}>
        <View style={isWide ? styles.actionWide : styles.action}>
          <Button label="Cancel" variant="secondary" onPress={onCancel} disabled={saving} />
        </View>
        <View style={isWide ? styles.actionWide : styles.action}>
          <Button label="Create trip" onPress={() => void submit()} loading={saving} />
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
