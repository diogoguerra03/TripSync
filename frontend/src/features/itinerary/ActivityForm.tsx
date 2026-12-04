import { useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Platform, StyleSheet, View, type TextInputInstance } from 'react-native';

import { useFocusWhenEditable } from '@/components/useFocusWhenEditable';
import { ACTIVITY_CATEGORIES, type ActivityChanges, type ActivityDto } from '@/api/activities';
import { ApiError } from '@/api/client';
import type { PlaceSuggestionDto } from '@/api/places';
import type { TripDto } from '@/api/trips';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { useAlert, useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { Icon } from '@/components/Icon';
import { ModalSheet } from '@/components/ModalSheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { effectivePlace, pinFor, samePlace } from '@/features/places/pin';
import { PlaceAttribution, savedCredits } from '@/features/places/PlaceAttribution';
import { PlaceSearchField } from '@/features/places/PlaceSearchField';
import { normalizeDateText, parseIsoParts } from '@/features/trips/dates';
import { DatePickerPanel, DateField, MAX_DATE, MIN_DATE } from '@/features/trips/DateField';
import { dropUnavailableTrip } from '@/features/trips/tripCache';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { codePointLength, normalizeDescription } from '@/features/trips/validation';
import { colors, radii, spacing, useLayout } from '@/theme';

import { isOvernight, tripDays } from './grouping';
import { editActivityHref, itineraryHref, newActivityHref, type ItineraryView } from './hrefs';
import { CATEGORY } from './labels';
import {
  CHANGED_MESSAGE,
  CONFLICT_MESSAGE,
  CONFLICT_NOT_RELOADED_MESSAGE,
  CREATE_UNCERTAIN_MESSAGE,
  CREATE_UNCERTAIN_NOT_RELOADED_MESSAGE,
  describeActivityError,
  MISSING_MESSAGE,
  RELOAD_FAILED_MESSAGE,
  RELOADED_MESSAGE,
  SAVE_UNCERTAIN_MESSAGE,
  SAVE_UNCERTAIN_NOT_RELOADED_MESSAGE,
} from './messages';
import { useActivityWrites } from './useActivityWrites';
import {
  ACTIVITY_DESCRIPTION_MAX,
  ACTIVITY_FIELDS,
  buildChanges,
  buildCreate,
  emptyValues,
  FIELD_LABEL,
  mapActivityFieldErrors,
  normalizeTimeText,
  sanitizeTimeInput,
  toValues,
  validateActivity,
  type ActivityErrors,
  type ActivityField,
  type ActivityValues,
} from './validation';

const FIX_FIELDS_MESSAGE = 'Check the highlighted fields and try again.';
const CHOOSE_LOCATION_MESSAGE = 'Choose which location to keep before saving.';
/** The description counter only appears close to the limit. */
const COUNTER_FROM = 1800;
/** How much of another member's text a conflict quotes. */
const QUOTE_MAX = 80;

const DISCARD_NEW = {
  title: 'Discard this activity?',
  description: 'What you have typed will be lost.',
};
const DISCARD_EDIT = {
  title: 'Discard changes?',
  description: 'Your unsaved changes to this activity will be lost.',
};

type Notice = { message: string; reload?: boolean };
/** What another change on the server did to this form (see the rebase below). */
type ServerChange = { updated: string[]; conflicts: string[] };

export type ActivityFormProps = {
  /** The newest known trip: its dates bound the date picker. */
  trip: TripDto;
  /** The activity being edited as it was when the dialog opened; null creates a new one. */
  first: ActivityDto | null;
  /** The activity as last read from the server (edit only). */
  latest?: ActivityDto;
  /** A read after the dialog opened no longer finds the activity. */
  gone?: boolean;
  /** The date a new activity starts with (null: unscheduled). */
  initialDate: string | null;
  /** The itinerary day to go back to. */
  returnDay: string | null;
  /** Whether the itinerary was showing its list or its map. */
  returnView?: ItineraryView;
  /** The trip is not accessible to this account. */
  lost: boolean;
  /** A write found that the trip is not accessible. */
  onUnavailable: () => void;
};

type LocationValues = Pick<ActivityValues, 'locationName' | 'address' | 'pin'>;

/** Name, address and map location are one thing: this compares all three. */
const sameLocation = (a: LocationValues, b: LocationValues) =>
  a.locationName === b.locationName &&
  a.address === b.address &&
  samePlace(effectivePlace(a), effectivePlace(b));

const locationOf = ({ locationName, address, pin }: LocationValues): LocationValues => ({
  locationName,
  address,
  pin,
});

const LOCATION_FIELDS: ActivityField[] = ['locationName', 'address'];

/** The fields as they appear on screen: the first invalid one in this order takes the focus. */
const SCREEN_ORDER: ActivityField[] = [
  'title',
  'category',
  'locationName',
  'address',
  'date',
  'startTime',
  'endTime',
  'description',
];

/** A titled part of the form, set apart from the one above by a line. */
function FormSection({
  title,
  first = false,
  children,
}: {
  title: string;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <View style={[styles.section, !first && styles.divided]}>
      <Text variant="heading" accessibilityRole="header" aria-level={3}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function describeValue(field: ActivityField, value: string | null): string {
  if (field === 'category') return CATEGORY[value as keyof typeof CATEGORY].label;
  if (field === 'date' && value === null) return 'Unscheduled';
  if (!value) return 'empty';
  const characters = Array.from(value);
  return characters.length > QUOTE_MAX
    ? `"${characters.slice(0, QUOTE_MAX).join('')}…"`
    : `"${value}"`;
}

/** The other member's location as it is now, to choose against. */
const theirLocation = (theirs: LocationValues) => [
  `Their location name: ${describeValue('locationName', theirs.locationName)}.`,
  `Their address: ${describeValue('address', theirs.address)}.`,
  `Their map location: ${effectivePlace(theirs) ? 'selected' : 'none'}.`,
];

/**
 * The form of "Add activity" and "Edit activity", in its dialog.
 *
 * An edit is based on one version of the activity (`base`): only what differs from it is sent, with
 * that version, so the server refuses it if someone else changed the activity meanwhile. A newer
 * version read in the background changes nothing here: the form says so and offers it. When it is
 * taken (after such a refusal, or because the user asks), fields the user has not touched take the
 * new values, typed fields keep their text, and the form says what happened. Nothing is ever sent
 * again without a new press.
 */
export function ActivityForm({
  trip,
  first,
  latest,
  gone = false,
  initialDate,
  returnDay,
  returnView = 'list',
  lost,
  onUnavailable,
}: ActivityFormProps) {
  const tripId = trip.id;
  const editing = first !== null;
  const userId = useAuth().user?.id ?? null;
  const { isWide } = useLayout();
  const toast = useToast();
  const { confirm } = useAlert();
  const writes = useActivityWrites(tripId);
  const queryClient = useQueryClient();
  const guard = useDiscardGuard(editing ? DISCARD_EDIT : DISCARD_NEW, {
    returnTo: editing
      ? editActivityHref(tripId, first.id, returnDay, returnView)
      : newActivityHref(tripId, initialDate, returnDay, returnView),
  });

  const [base, setBase] = useState<ActivityDto | null>(first);
  const [initial] = useState(() => (first ? toValues(first) : emptyValues(initialDate)));
  const baseValues = base ? toValues(base) : initial;
  const [values, setValues] = useState<ActivityValues>(initial);
  const [errors, setErrors] = useState<ActivityErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const focusField = useFocusWhenEditable(!saving);
  const [done, setDone] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [change, setChange] = useState<ServerChange | null>(null);
  /** Both this form and someone else changed the location: nothing is mixed, the user chooses. */
  const [locationConflict, setLocationConflict] = useState(false);
  const focused = useIsFocused();
  const [missing, setMissing] = useState(false);
  /** An earlier POST got no usable answer: adding again asks first. */
  const [maybeAdded, setMaybeAdded] = useState(false);
  const [lastDate, setLastDate] = useState(initial.date ?? '');
  const [calendar, setCalendar] = useState(false);
  /** The user asked for the newer version, or a refusal calls for it. */
  const [follow, setFollow] = useState(false);
  const running = useRef(false);
  const mounted = useRef(true);
  const inputs = useRef<Partial<Record<ActivityField, TextInputInstance | null>>>({});
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const newer = base && latest && latest.version > base.version ? latest : null;
  // Adjusting state while rendering: the newer version is taken (not while our own write runs).
  if (!saving && !done && follow && base && latest && newer) {
    setFollow(false);
    const theirs = toValues(latest);
    const next = { ...values };
    const updated: string[] = [];
    const conflicts: string[] = [];
    let typed = false;
    // A typed time needs its day: if the activity was unscheduled elsewhere meanwhile, the day
    // stays in the form (and is reported), so the time is never dropped without a decision.
    const keepDay =
      theirs.date === null &&
      values.date !== null &&
      (values.startTime !== baseValues.startTime || values.endTime !== baseValues.endTime) &&
      Boolean(values.startTime || values.endTime);
    for (const field of ACTIVITY_FIELDS) {
      if (LOCATION_FIELDS.includes(field)) continue; // the location is taken as a whole, below
      const changed = theirs[field] !== baseValues[field];
      if (values[field] === baseValues[field] && !(keepDay && field === 'date')) {
        Object.assign(next, { [field]: theirs[field] });
        if (changed) updated.push(FIELD_LABEL[field]);
      } else {
        typed = true;
        if (changed && theirs[field] !== values[field]) {
          conflicts.push(`${FIELD_LABEL[field]} is now ${describeValue(field, theirs[field])}.`);
        }
      }
    }
    const theyMoved = !sameLocation(theirs, baseValues);
    if (sameLocation(values, baseValues)) {
      Object.assign(next, locationOf(theirs));
      setLocationConflict(false);
      if (theyMoved) {
        for (const field of LOCATION_FIELDS) {
          if (theirs[field] !== baseValues[field]) updated.push(FIELD_LABEL[field]);
        }
        if (!samePlace(effectivePlace(theirs), effectivePlace(baseValues))) {
          updated.push('Map location');
        }
      }
    } else {
      typed = true;
      if (sameLocation(values, theirs)) setLocationConflict(false);
      else if (theyMoved) setLocationConflict(true);
    }
    setBase(latest);
    setValues(next);
    if (typed) setChange({ updated, conflicts });
  }

  const place = effectivePlace(values);
  // Nothing to choose once the two agree.
  const choosing = locationConflict && !sameLocation(values, baseValues);
  const dirty =
    ACTIVITY_FIELDS.some((field) => values[field] !== baseValues[field]) ||
    !samePlace(place, effectivePlace(baseValues));
  const { setDirty } = guard;
  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);

  const deleted = missing || gone;
  const blocked = lost || deleted;

  const context = {
    tripStart: trip.startDate,
    tripEnd: trip.endDate,
    previousDate: base?.date ?? null,
  };

  function edit<F extends ActivityField>(field: F, value: ActivityValues[F]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({
      ...current,
      [field]: undefined,
      // What is wrong with the end can depend on the start.
      ...(field === 'startTime' ? { endTime: undefined } : {}),
    }));
  }

  /** Name, address and map location together, from one choice. */
  function selectPlace(suggestion: PlaceSuggestionDto) {
    const address = suggestion.address ?? '';
    setValues((current) => ({
      ...current,
      locationName: suggestion.name,
      address,
      pin: pinFor(suggestion.place, suggestion.name, address),
    }));
    setErrors((current) => ({ ...current, locationName: undefined, address: undefined }));
    setLocationConflict(false);
    setNotice((current) => (current?.message === CHOOSE_LOCATION_MESSAGE ? null : current));
  }

  /** The search found the trip gone: forgotten like after any other request that did. */
  function tripLost() {
    if (userId !== null) dropUnavailableTrip(queryClient, userId, tripId);
    onUnavailable();
  }

  /** On leaving a field: tidy dates and times, then show its message once that is relevant. */
  function leaveField(field: ActivityField) {
    const next = { ...values };
    if (field === 'date' && next.date !== null) next.date = normalizeDateText(next.date);
    if (field === 'startTime' || field === 'endTime') next[field] = normalizeTimeText(next[field]);
    if (next[field] !== values[field]) setValues(next);
    const filled = field === 'date' || field === 'startTime' || field === 'endTime';
    if (submitted || (filled && next[field])) {
      setErrors((current) => ({ ...current, [field]: validateActivity(next, context)[field] }));
    }
  }

  /** The calendar is about to go: keyboard users continue in the date field. */
  function closeCalendar() {
    setCalendar(false);
    // On phones this would only raise the keyboard.
    if (Platform.OS === 'web') inputs.current.date?.focus();
  }

  function setScheduled(scheduled: boolean) {
    setCalendar(false);
    if (scheduled) {
      edit('date', lastDate);
    } else {
      setLastDate(values.date ?? '');
      edit('date', null);
      setErrors((current) => ({ ...current, startTime: undefined, endTime: undefined }));
    }
  }

  const goToItinerary = (day: string | null) =>
    router.dismissTo(itineraryHref(tripId, day, returnView));

  const close = () =>
    void guard.requestClose(() => {
      if (lost) router.navigate('/');
      else goToItinerary(returnDay);
    });

  /**
   * The write is on the server: close, on the day the activity is now. `unpinned`: the answer does
   * not carry the location that was sent (a server from before locations ignores it).
   */
  function finish(date: string | null, title: string, tone: 'success' | 'info' | 'unpinned') {
    setDone(true);
    guard.setSaving(false);
    guard.bypassGuard();
    const day = date && tripDays(trip.startDate, trip.endDate).includes(date) ? date : returnDay;
    if (guard.navigation.isFocused()) goToItinerary(day);
    else if (guard.navigation.canGoBack()) guard.navigation.goBack();
    try {
      if (tone === 'unpinned') {
        toast.info('Saved without the map location', {
          description: `The server did not keep it for "${title}". Try again after it is updated.`,
        });
      } else if (tone === 'success') {
        toast.success(editing ? 'Activity updated' : 'Activity added', { description: title });
      } else {
        toast.info('The activity now shows your changes', { description: title });
      }
    } catch {
      // A toast is a courtesy.
    }
  }

  function refused(error: unknown) {
    if (error instanceof ApiError && error.status === 400 && error.fieldErrors.length > 0) {
      const mapped = mapActivityFieldErrors(error.fieldErrors);
      setErrors(mapped.errors);
      setNotice({ message: mapped.other[0] ?? FIX_FIELDS_MESSAGE });
      const invalid = SCREEN_ORDER.find((field) => mapped.errors[field]);
      if (invalid) focusField(inputs.current[invalid]);
      return;
    }
    setNotice({ message: describeActivityError(error) });
  }

  async function sendCreate(next: ActivityValues) {
    const input = buildCreate(next);
    const outcome = await writes.create(input);
    if (!mounted.current) return;
    switch (outcome.kind) {
      case 'created': {
        const kept = !input.place || samePlace(outcome.activity.place, input.place);
        finish(outcome.activity.date, outcome.activity.title, kept ? 'success' : 'unpinned');
        return;
      }
      case 'uncertain':
        setMaybeAdded(true);
        setNotice({
          message: outcome.refreshed
            ? CREATE_UNCERTAIN_MESSAGE
            : CREATE_UNCERTAIN_NOT_RELOADED_MESSAGE,
        });
        return;
      case 'unavailable':
        onUnavailable();
        return;
      case 'failed':
        refused(outcome.error);
        return;
    }
  }

  async function sendUpdate(from: ActivityDto, changes: ActivityChanges) {
    const outcome = await writes.update(from.id, from.version, changes);
    if (!mounted.current) return;
    switch (outcome.kind) {
      case 'updated': {
        const kept = !changes.place || samePlace(outcome.activity.place, changes.place);
        finish(outcome.activity.date, outcome.activity.title, kept ? 'success' : 'unpinned');
        return;
      }
      case 'conflict':
        setFollow(true);
        setNotice(
          outcome.refreshed
            ? { message: CONFLICT_MESSAGE }
            : { message: CONFLICT_NOT_RELOADED_MESSAGE, reload: true },
        );
        return;
      case 'missing':
        setMissing(true);
        return;
      case 'uncertain': {
        const now = outcome.latest;
        if (now === null) {
          setMissing(true);
        } else if (
          now &&
          (Object.keys(changes) as (keyof ActivityChanges)[]).every((key) =>
            key === 'place'
              ? samePlace(now.place, changes.place ?? null)
              : now[key] === changes[key],
          )
        ) {
          finish(now.date, now.title, 'info');
        } else {
          // Only when theirs is known to be newer: a flag left set would take a later change unasked.
          if (now && now.version > from.version) setFollow(true);
          setNotice(
            outcome.refreshed
              ? { message: SAVE_UNCERTAIN_MESSAGE }
              : { message: SAVE_UNCERTAIN_NOT_RELOADED_MESSAGE, reload: true },
          );
        }
        return;
      }
      case 'unavailable':
        onUnavailable();
        return;
      case 'failed':
        refused(outcome.error);
        return;
    }
  }

  /** The single path of the primary button: one at a time, including the questions it asks. */
  async function submit() {
    if (running.current || blocked) return;
    setSubmitted(true);
    setNotice(null);
    if (choosing) {
      setNotice({ message: CHOOSE_LOCATION_MESSAGE });
      return;
    }
    const next: ActivityValues = {
      ...values,
      date: values.date === null ? null : normalizeDateText(values.date),
      startTime: normalizeTimeText(values.startTime),
      endTime: normalizeTimeText(values.endTime),
    };
    setValues(next);
    const found = validateActivity(next, context);
    setErrors(found);
    const invalid = SCREEN_ORDER.find((field) => found[field]);
    if (invalid) {
      inputs.current[invalid]?.focus();
      return;
    }
    running.current = true;
    try {
      if (next.date === null && (next.startTime || next.endTime)) {
        const remove = await confirm({
          variant: 'warning',
          title: 'Remove the times?',
          description: 'An unscheduled activity has no times. Saving will remove them.',
          confirmLabel: 'Remove times',
          cancelLabel: 'Keep editing',
          defaultFocus: 'cancel',
        });
        if (!remove || !mounted.current) return;
      }
      if (maybeAdded) {
        const again = await confirm({
          variant: 'warning',
          title: 'Add it again?',
          description:
            'The activity may already have been added. Adding it again could create a duplicate.',
          confirmLabel: 'Add again',
          cancelLabel: 'Keep editing',
          defaultFocus: 'cancel',
        });
        if (!again || !mounted.current) return;
      }
      const changes = base ? buildChanges(base, next) : null;
      if (base && !changes) {
        // Only whitespace or the like differed: nothing to send.
        guard.bypassGuard();
        goToItinerary(returnDay);
        return;
      }
      setChange(null);
      setSaving(true);
      guard.setSaving(true);
      try {
        if (base && changes) await sendUpdate(base, changes);
        else await sendCreate(next);
      } finally {
        if (mounted.current) setSaving(false);
        guard.setSaving(false);
      }
    } finally {
      running.current = false;
    }
  }

  /** "Reload activity": one GET, after a read that failed. Sends nothing. */
  async function reload() {
    if (running.current || userId === null) return;
    running.current = true;
    setSaving(true);
    try {
      const read = await writes.readAgain(userId);
      if (!mounted.current) return;
      if (read.kind === 'gone') onUnavailable();
      else if (read.kind === 'failed') {
        setNotice({ message: RELOAD_FAILED_MESSAGE, reload: true });
      } else if (base && !read.items.some((a) => a.id === base.id)) {
        setMissing(true);
        setNotice(null);
      } else {
        const theirs = read.items.find((a) => a.id === base?.id);
        if (base && theirs && theirs.version > base.version) setFollow(true);
        setNotice({ message: RELOADED_MESSAGE });
      }
    } finally {
      running.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  const text = (
    field: 'title' | 'description' | 'locationName' | 'address',
    label: string,
    extra: { placeholder?: string; multiline?: boolean; counter?: string; over?: boolean } = {},
  ) => (
    <TextField
      ref={(node) => {
        inputs.current[field] = node;
      }}
      label={label}
      value={values[field]}
      onChangeText={(v) => edit(field, v)}
      onBlur={() => leaveField(field)}
      error={errors[field]}
      placeholder={extra.placeholder}
      multiline={extra.multiline}
      counter={extra.counter}
      counterInvalid={extra.over}
      autoCapitalize="sentences"
      editable={!saving}
    />
  );

  const time = (field: 'startTime' | 'endTime', label: string, hint?: string) => (
    <TextField
      ref={(node) => {
        inputs.current[field] = node;
      }}
      label={label}
      value={values[field]}
      onChangeText={(v) => edit(field, sanitizeTimeInput(v))}
      onBlur={() => leaveField(field)}
      error={errors[field]}
      hint={hint}
      placeholder="HH:mm"
      keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
      autoComplete="off"
      autoCorrect={false}
      editable={!saving}
    />
  );

  const scheduled = values.date !== null;
  const outsideKept =
    base?.date != null &&
    values.date === base.date &&
    (base.date < trip.startDate || base.date > trip.endDate);
  const overnight = isOvernight(
    normalizeTimeText(values.startTime),
    normalizeTimeText(values.endTime),
  );
  const descriptionLength = codePointLength(normalizeDescription(values.description));
  const row = [styles.row, isWide && styles.rowWide];
  const cell = isWide ? styles.cell : undefined;

  const message = deleted
    ? MISSING_MESSAGE
    : (notice?.message ?? (change ? CHANGED_MESSAGE : null));

  const footer = (
    <View style={styles.footer}>
      {lost ? null : message ? (
        <Banner
          tone="error"
          message={message}
          action={
            notice?.reload && !deleted ? (
              <Button
                label="Reload activity"
                variant="secondary"
                onPress={() => void reload()}
                loading={saving}
              />
            ) : undefined
          }
        />
      ) : null}
      <FormActions
        cancel={<Button label="Cancel" variant="secondary" onPress={close} disabled={saving} />}
        primary={
          <Button
            label={editing ? 'Save changes' : maybeAdded ? 'Add again' : 'Add activity'}
            onPress={() => void submit()}
            loading={saving}
            disabled={blocked || (editing && !dirty)}
          />
        }
      />
    </View>
  );

  return (
    <ModalSheet
      title={editing ? 'Edit activity' : 'Add activity'}
      subtitle={trip.name}
      onClose={close}
      closeDisabled={saving}
      footer={footer}
    >
      <View style={styles.body}>
        {lost ? (
          <>
            <Banner
              tone="error"
              message="This trip is no longer accessible to you. It may have been deleted, or your access may have changed."
              action={<Button label="Back to My Trips" variant="secondary" onPress={close} />}
            />
          </>
        ) : null}
        {newer && !follow && !saving && !done && !deleted && !lost ? (
          <Banner
            tone="warning"
            message="Someone else changed this activity."
            compact
            announce
            action={
              <Button label="Show changes" variant="secondary" onPress={() => setFollow(true)} />
            }
          />
        ) : null}
        {/* In the scrolling body: the footer must keep room for its buttons. */}
        {change && !deleted && (change.conflicts.length > 0 || change.updated.length > 0) ? (
          <View style={styles.group}>
            {change.conflicts.map((line) => (
              <Text key={line} variant="caption">
                {line}
              </Text>
            ))}
            {change.updated.length > 0 ? (
              <Text variant="caption" color="muted">
                {`Updated from the server: ${change.updated.join(', ')}.`}
              </Text>
            ) : null}
          </View>
        ) : null}
        <FormSection title="Activity details" first>
          {text('title', 'Title', { placeholder: 'e.g. Dinner by the river' })}

          <View style={styles.group}>
            <Text variant="label">Category</Text>
            <ChipGroup
              label="Category"
              kind="choice"
              value={values.category}
              onChange={(v) => edit('category', v)}
              disabled={saving}
              options={ACTIVITY_CATEGORIES.map((value) => ({
                value,
                label: CATEGORY[value].label,
                icon: CATEGORY[value].icon,
              }))}
            />
          </View>
        </FormSection>

        <FormSection title="Location">
          <PlaceSearchField
            userId={userId}
            tripId={tripId}
            active={focused && !blocked && !saving && !done}
            editable={!saving && !blocked}
            onSelect={selectPlace}
            onTripLost={tripLost}
          />
          {place ? (
            <View style={styles.pin}>
              <View style={styles.pinRow}>
                <Icon name="location" size={18} color={colors.primary} />
                <Text variant="label" style={styles.pinText}>
                  Map location selected
                </Text>
                <Button
                  label="Remove"
                  accessibilityLabel="Remove map location"
                  variant="ghost"
                  onPress={() => setValues((current) => ({ ...current, pin: null }))}
                  disabled={saving}
                />
              </View>
              <PlaceAttribution credits={savedCredits([place.attribution])} />
            </View>
          ) : values.pin ? (
            <Text variant="caption" color="accentStrong" role="status">
              The location text changed, so the map location will be removed. Search again to pin
              it.
            </Text>
          ) : null}
          {choosing && !deleted ? (
            <View style={styles.group}>
              <Text variant="label">Another member changed the location too.</Text>
              {theirLocation(baseValues).map((line) => (
                <Text key={line} variant="caption">
                  {line}
                </Text>
              ))}
              <View style={styles.choices}>
                <Button
                  label="Keep my location"
                  variant="secondary"
                  onPress={() => {
                    setLocationConflict(false);
                    setNotice(null);
                  }}
                  disabled={saving}
                />
                <Button
                  label="Use their location"
                  variant="secondary"
                  onPress={() => {
                    if (base) setValues((v) => ({ ...v, ...locationOf(toValues(base)) }));
                    setLocationConflict(false);
                    setNotice(null);
                  }}
                  disabled={saving}
                />
              </View>
            </View>
          ) : null}
          {text('locationName', 'Location name (optional)', {
            placeholder: 'e.g. Time Out Market',
          })}
          {text('address', 'Address (optional)')}
        </FormSection>

        <FormSection title="Schedule">
          <View style={styles.group}>
            <Text variant="label">When</Text>
            <ChipGroup
              label="When"
              kind="choice"
              value={scheduled ? 'day' : 'none'}
              onChange={(v) => setScheduled(v === 'day')}
              disabled={saving}
              options={[
                { value: 'day', label: 'On a day' },
                { value: 'none', label: 'Unscheduled' },
              ]}
            />
          </View>

          {scheduled ? (
            <>
              <DateField
                ref={(node) => {
                  inputs.current.date = node;
                }}
                label="Date"
                value={values.date ?? ''}
                onChange={(v) => edit('date', v)}
                onBlur={() => leaveField('date')}
                error={errors.date}
                editable={!saving}
                calendarOpen={calendar}
                onToggleCalendar={() => {
                  Keyboard.dismiss();
                  setCalendar((open) => !open);
                }}
              />
              {calendar ? (
                <DatePickerPanel
                  label="date"
                  value={values.date ?? ''}
                  min={parseIsoParts(trip.startDate) ?? MIN_DATE}
                  max={parseIsoParts(trip.endDate) ?? MAX_DATE}
                  onSelect={(date) => {
                    edit('date', date);
                    closeCalendar();
                  }}
                  onClose={closeCalendar}
                />
              ) : null}
              {outsideKept ? (
                <Banner
                  tone="info"
                  message="This date is outside the trip. You can keep it, or choose a day of the trip."
                />
              ) : null}
              <View style={row}>
                <View style={cell}>{time('startTime', 'Start time (optional)')}</View>
                <View style={cell}>
                  {time(
                    'endTime',
                    'End time (optional)',
                    overnight ? 'Ends the next day' : undefined,
                  )}
                </View>
              </View>
            </>
          ) : (
            <Text color="muted">
              {values.startTime || values.endTime
                ? 'Times are not kept for unscheduled activities.'
                : 'No day yet, so no times.'}
            </Text>
          )}
        </FormSection>

        <FormSection title="Additional details">
          {text('description', 'Description (optional)', {
            multiline: true,
            counter:
              descriptionLength >= COUNTER_FROM
                ? `${descriptionLength} / ${ACTIVITY_DESCRIPTION_MAX}`
                : undefined,
            over: descriptionLength > ACTIVITY_DESCRIPTION_MAX,
          })}
        </FormSection>
      </View>
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.lg },
  section: { gap: spacing.lg },
  divided: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.lg },
  group: { gap: spacing.sm },
  row: { gap: spacing.lg },
  rowWide: { flexDirection: 'row', alignItems: 'flex-start' },
  cell: { flex: 1, minWidth: 0 },
  footer: { gap: spacing.md },
  pin: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.primarySoft,
  },
  pinRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pinText: { flex: 1 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
