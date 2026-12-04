import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, StyleSheet, View, type TextInputInstance } from 'react-native';

import {
  BOOKING_CATEGORIES,
  BOOKING_NOTES_MAX,
  BOOKING_STATUSES,
  MAX_BOOKINGS,
  type BookingDto,
} from '@/api/bookings';
import { ApiError } from '@/api/client';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { ModalSheet } from '@/components/ModalSheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { itineraryKeys } from '@/features/itinerary/itineraryCache';
import { useActivities } from '@/features/itinerary/useActivities';
import { normalizeTimeText, sanitizeTimeInput } from '@/features/itinerary/validation';
import { deletedWhileEditing } from '@/features/realtime/messages';
import { DateField, DatePickerPanel } from '@/features/trips/DateField';
import { normalizeDateText } from '@/features/trips/dates';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { codePointLength, normalizeDescription } from '@/features/trips/validation';
import { spacing, useLayout } from '@/theme';

import { bookingKeys } from './bookingCache';
import { canCopy, copyText } from './clipboard';
import { leaveBookingDialog } from './DialogShell';
import { editBookingHref, newBookingHref } from './hrefs';
import {
  CATEGORY_ICON,
  CATEGORY_LABEL,
  ENDPOINT_NOUNS,
  ROUTE_WORDS,
  STATUS_ICON,
  STATUS_LABEL,
} from './labels';
import { LinkPicker } from './LinkPicker';
import {
  buildChanges,
  buildCreate,
  emptyValues,
  hasChanges,
  hasRoute,
  LINK_GONE_CODES,
  mapServerErrors,
  rebase,
  validateValues,
  valuesOf,
  type BookingErrors,
  type BookingField,
  type BookingValues,
} from './logic';
import { CREATE_UNCERTAIN, describeBookingError, PRIVACY_NOTICE, SAVE_UNCERTAIN } from './messages';
import { useExpenseOptions } from './useBookings';
import { useBookingWrites } from './useBookingWrites';

const MIN_PARTS = { y: 1900, m: 1, d: 1 };
const MAX_PARTS = { y: 2200, m: 12, d: 31 };

const CHANGED_MESSAGE =
  'Someone else changed this booking. What you had not touched is up to date; check, then save again.';
const ZONE_HINT = 'Optional. e.g. Europe/Lisbon or UTC. Never guessed from the place.';

/** The text fields from top to bottom: the first one refused gets the focus. */
const SCREEN_ORDER: BookingField[] = [
  'title',
  'provider',
  'origin',
  'destination',
  'startDate',
  'startTime',
  'startTimeZone',
  'endDate',
  'endTime',
  'endTimeZone',
  'locationName',
  'address',
  'confirmationRef',
  'url',
  'notes',
];

const same = (a: BookingValues, b: BookingValues) => JSON.stringify(a) === JSON.stringify(b);

type Props = {
  mode: 'new' | 'edit';
  tripId: string;
  /** Edit: the booking as it was when the dialog opened. */
  first?: BookingDto;
  /** Edit: as last read. */
  latest?: BookingDto;
  /** Edit: it was deleted while the dialog was open. */
  gone?: boolean;
  /** New: how many there are, as far as known, for the limit. */
  count?: number;
  onLost: () => void;
};

/** The dialog for a new booking and for editing one: the same fields, adapted to the category. */
export function BookingForm({ mode, tripId, first, latest, gone = false, count, onLost }: Props) {
  const editing = mode === 'edit' && first !== undefined;
  const toast = useToast();
  const { isWide } = useLayout();
  const focused = useIsFocused();
  const writes = useBookingWrites(tripId);
  const guard = useDiscardGuard(
    editing
      ? {
          title: 'Discard changes?',
          description: 'Your unsaved changes to this booking will be lost.',
        }
      : { title: 'Discard this booking?', description: 'What you have typed will be lost.' },
    { returnTo: editing ? editBookingHref(tripId, first.id) : newBookingHref(tripId) },
  );
  const { setDirty, setSaving: setGuardSaving } = guard;
  const [base, setBase] = useState(() => ({
    values: first ? valuesOf(first) : emptyValues(),
    version: first?.version ?? 0,
  }));
  const [values, setValues] = useState<BookingValues>(base.values);
  const [errors, setErrors] = useState<BookingErrors>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [unclear, setUnclear] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [calendar, setCalendar] = useState<'start' | 'end' | null>(null);
  const [wantsLists, setWantsLists] = useState({ activity: false, expense: false });
  const running = useRef(false);
  const inputs = useRef<Partial<Record<BookingField, TextInputInstance | null>>>({});
  const input = (field: BookingField) => (node: TextInputInstance | null) => {
    inputs.current[field] = node;
  };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const queryClient = useQueryClient();
  const userId = useAuth().user?.id ?? null;
  const activities = useActivities(tripId, { enabled: focused && wantsLists.activity });
  const expenses = useExpenseOptions(tripId, { enabled: focused && wantsLists.expense });

  /** The user asked for the newer version, or a refusal calls for it. */
  const [follow, setFollow] = useState(false);
  // The deleting of a linked expense changes no version, so the link is compared on its own too.
  const newer = editing && latest !== undefined && latest.version > base.version;
  const unlinked =
    editing &&
    latest !== undefined &&
    latest.version === base.version &&
    valuesOf(latest).expenseId !== base.values.expenseId;
  // A newer version is only taken when asked for: untouched fields follow, what was typed stays.
  if (((newer && follow) || unlinked) && latest && !saving && !done) {
    const now = valuesOf(latest);
    const merged = rebase(base.values, values, now);
    setFollow(false);
    setValues(merged.values);
    setBase({ values: now, version: latest.version });
    if (merged.typed && latest.version > base.version) setChanged(true);
  }

  const dirty = !done && (editing ? !same(values, base.values) : !same(values, emptyValues()));
  useEffect(() => {
    setDirty(dirty && !gone);
  }, [dirty, gone, setDirty]);

  const close = () => void guard.requestClose(() => leaveBookingDialog(tripId));

  function edit(field: BookingField, value: string) {
    setValues((now) => ({ ...now, [field]: value }));
    setErrors((now) => (now[field] ? { ...now, [field]: undefined } : now));
  }
  const tidy = (field: 'startDate' | 'endDate' | 'startTime' | 'endTime') =>
    setValues((now) => ({
      ...now,
      [field]: field.endsWith('Date')
        ? normalizeDateText(now[field])
        : normalizeTimeText(now[field]),
    }));

  const category = values.category;
  const route = hasRoute(category);
  const routeValues = values.origin.trim() !== '' || values.destination.trim() !== '';
  /** The category has no route but the fields still hold one: shown, and they block saving. */
  const routeBlocked = !route && routeValues;
  const nouns = ENDPOINT_NOUNS[category];
  const words = ROUTE_WORDS[category];
  const limit =
    !editing && count !== undefined && count >= MAX_BOOKINGS
      ? 'This trip has reached its limit of 200 bookings.'
      : null;

  function finish(title: string) {
    setDone(true);
    guard.bypassGuard();
    if (guard.navigation.isFocused()) leaveBookingDialog(tripId);
    toast.success(editing ? 'Booking updated' : 'Booking created', { description: title });
  }

  /** What the server refused, on the fields where it can be shown, or as a message. */
  function refused(error: unknown) {
    if (error instanceof ApiError && error.kind === 'http' && error.status === 422) {
      const { fields, general } = mapServerErrors(error.fieldErrors);
      if (error.fieldErrors.some((f) => f.code && LINK_GONE_CODES.has(f.code))) {
        // What the pickers offer is old: read both lists again.
        void queryClient.invalidateQueries({
          queryKey: itineraryKeys.trip(userId, tripId),
          exact: true,
        });
        void queryClient.invalidateQueries({
          queryKey: bookingKeys.expenseOptions(userId, tripId),
          exact: true,
        });
      }
      setErrors(fields);
      setNotice(
        general ??
          (Object.keys(fields).length > 0
            ? 'Some details were not accepted. Check the fields below.'
            : describeBookingError(error)),
      );
      return;
    }
    setNotice(describeBookingError(error));
  }

  async function save() {
    if (running.current || gone || limit) return;
    const found = validateValues(values);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      setNotice('Some details need fixing. Check the fields below.');
      const invalid = SCREEN_ORDER.find((field) => found[field]);
      if (invalid) inputs.current[invalid]?.focus();
      return;
    }
    const changes = editing ? buildChanges(base.values, values) : null;
    if (editing && changes && !hasChanges(changes)) {
      toast.info('No changes', { description: 'The booking is as it was.' });
      guard.bypassGuard();
      leaveBookingDialog(tripId);
      return;
    }
    running.current = true;
    setErrors({});
    setNotice(null);
    setChanged(false);
    setSaving(true);
    setGuardSaving(true);
    const title = values.title.trim();
    const outcome = editing
      ? await writes.update(first.id, { ...(changes as object), version: base.version })
      : await writes.create(buildCreate(values));
    running.current = false;
    if (!mounted.current) {
      // The dialog went (another trip, a link): the result is still said.
      if (outcome.kind === 'uncertain') toast.warning(editing ? SAVE_UNCERTAIN : CREATE_UNCERTAIN);
      else if (outcome.kind === 'failed' || outcome.kind === 'missing') {
        toast.error(describeBookingError(outcome.error));
      }
      return;
    }
    setSaving(false);
    setGuardSaving(false);
    if (outcome.kind === 'done') finish(title);
    else if (outcome.kind === 'uncertain') {
      if (editing) {
        const now = outcome.latest?.find((b) => b.id === first.id);
        if (now && !hasChanges(buildChanges(valuesOf(now), values))) finish(title);
        else {
          // Only when theirs is known to be newer: a flag left set would take a later change unasked.
          if (now && now.version > base.version) setFollow(true);
          setNotice(SAVE_UNCERTAIN);
        }
      } else {
        // A booking on the list that looks the same proves nothing: another member may have added
        // it. The list was read again; the person looks, and decides whether to send it again.
        setUnclear(true);
        setNotice(CREATE_UNCERTAIN);
      }
    } else if (outcome.kind === 'unavailable') onLost();
    else if (outcome.kind === 'missing') {
      // Deleted by someone else: nothing left to edit.
      setDone(true);
      guard.bypassGuard();
      toast.error(describeBookingError(outcome.error));
      if (guard.navigation.isFocused()) leaveBookingDialog(tripId);
    } else if (outcome.kind === 'conflict') {
      // The merge above says what happened; without their version there is only the message.
      setFollow(true);
      if (!outcome.current) setNotice(describeBookingError(outcome.error));
    } else if (outcome.kind === 'failed') refused(outcome.error);
  }

  const row = [styles.row, isWide && styles.rowWide];
  const cell = isWide ? styles.cell : undefined;

  const text = (
    field: BookingField,
    label: string,
    extra: {
      hint?: string;
      placeholder?: string;
      multiline?: boolean;
      counter?: string;
      over?: boolean;
      autoCapitalize?: 'none' | 'sentences';
    } = {},
  ) => (
    <TextField
      ref={input(field)}
      label={label}
      value={values[field]}
      onChangeText={(v) => edit(field, v)}
      error={errors[field]}
      hint={extra.hint}
      placeholder={extra.placeholder}
      multiline={extra.multiline}
      counter={extra.counter}
      counterInvalid={extra.over}
      autoCapitalize={extra.autoCapitalize ?? 'sentences'}
      autoCorrect={false}
      editable={!saving}
    />
  );

  function closeCalendar(field: 'startDate' | 'endDate') {
    setCalendar(null);
    // On phones this would only raise the keyboard.
    if (Platform.OS === 'web') inputs.current[field]?.focus();
  }

  const endpoint = (side: 'start' | 'end') => {
    const noun = nouns[side];
    const date = `${side}Date` as const;
    const time = `${side}Time` as const;
    const zone = `${side}TimeZone` as const;
    return (
      <View style={styles.group}>
        <Text variant="label" accessibilityRole="header" aria-level={3}>
          {noun}
        </Text>
        <View style={row}>
          <View style={cell}>
            <DateField
              ref={input(date)}
              label={`${noun} date`}
              value={values[date]}
              onChange={(v) => edit(date, v)}
              onBlur={() => tidy(date)}
              error={errors[date]}
              editable={!saving}
              calendarOpen={calendar === side}
              onToggleCalendar={() => {
                Keyboard.dismiss();
                setCalendar((open) => (open === side ? null : side));
              }}
            />
          </View>
          <View style={cell}>
            <TextField
              ref={input(time)}
              label={`${noun} time`}
              value={values[time]}
              onChangeText={(v) => edit(time, sanitizeTimeInput(v))}
              onBlur={() => tidy(time)}
              error={errors[time]}
              placeholder="HH:mm"
              keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
              autoComplete="off"
              autoCorrect={false}
              editable={!saving}
            />
          </View>
        </View>
        <TextField
          ref={input(zone)}
          label={`${noun} time zone`}
          value={values[zone]}
          onChangeText={(v) => edit(zone, v)}
          error={errors[zone]}
          hint={ZONE_HINT}
          placeholder="Europe/Lisbon"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          editable={!saving}
        />
        {calendar === side ? (
          <DatePickerPanel
            label={`${noun.toLowerCase()} date`}
            value={values[date]}
            min={MIN_PARTS}
            max={MAX_PARTS}
            openAt={null}
            onSelect={(iso) => {
              edit(date, iso);
              closeCalendar(date);
            }}
            onClose={() => closeCalendar(date)}
          />
        ) : null}
      </View>
    );
  };

  const notesLength = codePointLength(normalizeDescription(values.notes));
  const reference = values.confirmationRef.trim();

  return (
    <ModalSheet
      title={editing ? 'Edit booking' : 'New booking'}
      onClose={close}
      closeDisabled={saving}
      compactFooter
      compactHeader
      footer={
        <FormActions
          cancel={<Button label="Cancel" variant="secondary" onPress={close} inactive={saving} />}
          primary={
            <Button
              label={editing ? 'Save' : unclear ? 'Create anyway' : 'Create booking'}
              onPress={() => void save()}
              loading={saving}
              inactive={gone || Boolean(limit)}
            />
          }
        />
      }
    >
      <View style={styles.body}>
        {notice ? <Banner tone="error" message={notice} /> : null}
        {/* A later refusal says nothing about the attempt that was never answered. */}
        {unclear && notice !== CREATE_UNCERTAIN ? (
          <Banner tone="info" message={CREATE_UNCERTAIN} />
        ) : null}
        {limit ? <Banner tone="info" message={limit} /> : null}
        {gone ? <Banner tone="error" message={deletedWhileEditing('booking')} /> : null}
        {changed ? <Banner tone="info" message={CHANGED_MESSAGE} announce /> : null}
        {newer && !follow && !saving && !done && !gone ? (
          <Banner
            tone="warning"
            message="Someone else changed this booking."
            compact
            announce
            action={
              <Button label="Show changes" variant="secondary" onPress={() => setFollow(true)} />
            }
          />
        ) : null}

        <View style={isWide ? styles.group : styles.groupCompact}>
          <Text variant="label">Category</Text>
          <ChipGroup
            label="Category"
            kind="choice"
            options={BOOKING_CATEGORIES.map((value) => ({
              value,
              label: CATEGORY_LABEL[value],
              icon: CATEGORY_ICON[value],
            }))}
            value={category}
            onChange={(next) => setValues((now) => ({ ...now, category: next }))}
            disabled={saving}
            scroll={!isWide}
          />
        </View>
        <View style={styles.group}>
          <Text variant="label">Status</Text>
          <ChipGroup
            label="Status"
            kind={isWide ? 'choice' : 'segmented'}
            fill={!isWide}
            options={BOOKING_STATUSES.map((value) => ({
              value,
              label: STATUS_LABEL[value],
              icon: STATUS_ICON[value],
            }))}
            value={values.status}
            onChange={(next) => setValues((now) => ({ ...now, status: next }))}
            disabled={saving}
          />
        </View>

        {text('title', 'Title', { placeholder: 'e.g. Flight to Lisbon' })}
        {text('provider', 'Provider (optional)', { placeholder: 'e.g. TAP Air Portugal' })}

        {route || routeBlocked ? (
          <View style={styles.group}>
            {routeBlocked ? (
              <View style={styles.warning} role="alert">
                <Text variant="caption" color="error">
                  {`${CATEGORY_LABEL[category]} has no origin or destination. They are not saved with it: clear them to save.`}
                </Text>
                <Button
                  label="Clear origin and destination"
                  variant="secondary"
                  disabled={saving}
                  onPress={() => {
                    setValues((now) => ({ ...now, origin: '', destination: '' }));
                    setErrors((now) => ({ ...now, origin: undefined, destination: undefined }));
                  }}
                />
              </View>
            ) : null}
            <View style={row}>
              <View style={cell}>{text('origin', words.origin)}</View>
              <View style={cell}>{text('destination', words.destination)}</View>
            </View>
          </View>
        ) : null}

        {endpoint('start')}
        {endpoint('end')}

        <View style={row}>
          <View style={cell}>{text('locationName', 'Location name (optional)')}</View>
          <View style={cell}>{text('address', 'Address (optional)')}</View>
        </View>

        <View style={styles.group}>
          <Banner tone="info" message={PRIVACY_NOTICE} />
          <View style={styles.reference}>
            <View style={styles.referenceField}>
              {text('confirmationRef', 'Confirmation reference (optional)', {
                autoCapitalize: 'none',
              })}
            </View>
            {canCopy() && reference ? (
              <Button
                label="Copy"
                accessibilityLabel="Copy confirmation reference"
                variant="secondary"
                onPress={() =>
                  void copyText(reference).then((ok) =>
                    ok
                      ? toast.success('Confirmation reference copied')
                      : toast.error('Could not copy', {
                          description: 'Select the text and copy it.',
                        }),
                  )
                }
              />
            ) : null}
          </View>
          {text('url', 'Link (optional)', {
            hint: 'A full https:// address. It is opened only from a booking card.',
            placeholder: 'https://',
            autoCapitalize: 'none',
          })}
          {text('notes', 'Notes (optional)', {
            multiline: true,
            counter: `${notesLength} / ${BOOKING_NOTES_MAX}`,
            over: notesLength > BOOKING_NOTES_MAX,
          })}
        </View>

        <LinkPicker
          noun="activity"
          value={values.activityId}
          savedTitle={first?.activity?.title ?? null}
          options={activities.activities?.map((a) => ({ id: a.id, title: a.title }))}
          loading={activities.isLoading}
          failed={activities.failed}
          onOpen={() => setWantsLists((now) => ({ ...now, activity: true }))}
          onRetry={activities.refetch}
          onChange={(id) => edit('activityId', id)}
          disabled={saving}
          emptyText="This trip has no activities yet."
          error={errors.activityId}
        />
        <LinkPicker
          noun="expense"
          value={values.expenseId}
          savedTitle={first?.expense?.title ?? null}
          options={expenses.options}
          loading={expenses.loading}
          failed={expenses.failed}
          onOpen={() => setWantsLists((now) => ({ ...now, expense: true }))}
          onRetry={expenses.refetch}
          onChange={(id) => edit('expenseId', id)}
          disabled={saving}
          emptyText="This trip has no expenses yet."
          error={errors.expenseId}
        />
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
  group: { gap: spacing.sm },
  // The scrolling chips bring their own space above them.
  groupCompact: { gap: spacing.xs },
  row: { gap: spacing.md },
  rowWide: { flexDirection: 'row', alignItems: 'flex-start' },
  cell: { flex: 1, minWidth: 0 },
  warning: { gap: spacing.sm },
  reference: { gap: spacing.sm },
  referenceField: { flexShrink: 1 },
});
