import { useEffect, useRef, useState, type Ref } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type KeyDownEvent,
  type TextInputInstance,
} from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import {
  addDays,
  compareParts,
  daysInMonth,
  formatIsoParts,
  normalizeDateText,
  parseIsoParts,
  todayParts,
  weekdayOf,
  type IsoParts,
} from './dates';
import { formatLongDate, formatShortDate, MONTH_NAMES } from './format';

/**
 * What a date field accepts while the user types: digits and dashes, at most ten characters. This
 * only drops characters that can never be part of a date; it adds nothing, moves nothing and
 * inserts no dashes, so typing, deleting and editing in the middle never rewrite the text (and the
 * caret stays where it is). Making the text `YYYY-MM-DD` happens on paste, on blur and on submit
 * (`normalizeDateText`).
 */
export function sanitizeDateInput(text: string): string {
  return text.replace(/[^\d-]/g, '').slice(0, 10);
}

/**
 * The text to store after a change. A change of more than one character at once is a paste (typing
 * and deleting move by one): a pasted date in a recognisable form such as "2027-3-5", "2027/3/5" or
 * "20270305" is rewritten to `YYYY-MM-DD` right away. Everything else is only sanitised.
 */
export function acceptDateChange(previous: string, text: string): string {
  if (Math.abs(text.length - previous.length) > 1) {
    const pasted = normalizeDateText(text);
    if (pasted !== text) return pasted;
  }
  return sanitizeDateInput(text);
}

type DateFieldProps = {
  label: string;
  /** The text as typed. It is `YYYY-MM-DD` only after paste, blur or submit made it so. */
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  error?: string | null;
  calendarOpen: boolean;
  onToggleCalendar: () => void;
  editable?: boolean;
  /** Enter pressed in the field. */
  onSubmitEditing?: () => void;
  ref?: Ref<TextInputInstance>;
};

/**
 * A date typed as `YYYY-MM-DD` with a calendar button. Typing is the direct path for keyboard and
 * screen-reader users; the calendar (`DatePickerPanel`, which the parent renders so it can span
 * the full form width) is the visual one. Both end up as the same `YYYY-MM-DD` string, which is
 * what the API receives. The text is not masked: it is kept exactly as typed (digits and dashes
 * only) and tidied up when the user leaves the field or submits, so a shorter form such as
 * "2027-3-5" or "20270305" is fine to type. The echo below the field shows the date once the text
 * is a real `YYYY-MM-DD` date.
 */
export function DateField({
  label,
  value,
  onChange,
  onBlur,
  error,
  calendarOpen,
  onToggleCalendar,
  editable = true,
  onSubmitEditing,
  ref,
}: DateFieldProps) {
  const echo = formatShortDate(value);
  return (
    <TextField
      ref={ref}
      label={label}
      value={value}
      onChangeText={(text) => onChange(acceptDateChange(value, text))}
      onBlur={onBlur}
      error={error}
      editable={editable}
      hint={echo ?? undefined}
      placeholder="YYYY-MM-DD"
      // The digit-only pads have no dash on iOS; "20270305" works too (see normalizeDateText).
      keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'numeric'}
      autoComplete="off"
      autoCorrect={false}
      autoCapitalize="none"
      returnKeyType="next"
      submitBehavior="submit"
      blurOnSubmit={false} // react-native-web has no submitBehavior yet
      onSubmitEditing={onSubmitEditing}
      onKeyPress={(e) => {
        // Escape closes an open calendar (and only that: a dialog around the form stays).
        if (calendarOpen && e.nativeEvent.key === 'Escape') {
          (e as { preventDefault?: () => void }).preventDefault?.();
          onToggleCalendar();
        }
      }}
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${calendarOpen ? 'Close' : 'Open'} calendar for ${label.toLowerCase()}`}
          accessibilityState={{ expanded: calendarOpen, disabled: !editable }}
          disabled={!editable}
          onPress={onToggleCalendar}
          style={({ pressed }) => [styles.calendarButton, pressed && styles.pressed]}
        >
          <Icon name="calendar-outline" color={colors.primary} size={22} />
        </Pressable>
      }
    />
  );
}

export const MIN_DATE: IsoParts = { y: 2000, m: 1, d: 1 };
export const MAX_DATE: IsoParts = { y: 2100, m: 12, d: 31 };

type PanelProps = {
  /** Names the calendar for assistive technology, e.g. "start date". */
  label: string;
  /** Current text of the field: selected when it is a valid date. */
  value: string;
  /** First and last selectable day (inclusive). */
  min: IsoParts;
  max: IsoParts;
  /** Month shown when `value` is not a date (e.g. the start date's month for the end date). */
  openAt?: IsoParts | null;
  onSelect: (iso: string) => void;
  onClose: () => void;
  /**
   * Web: when the value cannot be selected (empty, or out of range), focus the first day that can
   * be, so the keyboard is in the calendar all the same.
   */
  focusFirstDay?: boolean;
};

const WEEKDAY_HEADERS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const monthOf = ({ y, m }: IsoParts) => ({ y, m });

function clamp(day: IsoParts, min: IsoParts, max: IsoParts): IsoParts {
  if (compareParts(day, min) < 0) return min;
  if (compareParts(day, max) > 0) return max;
  return day;
}

/** Whether any day of the month lies inside [min, max]. */
function monthAllowed(y: number, m: number, min: IsoParts, max: IsoParts): boolean {
  const first = { y, m, d: 1 };
  const last = { y, m, d: daysInMonth(y, m) };
  return compareParts(last, min) >= 0 && compareParts(first, max) <= 0;
}

/**
 * Month grid on plain {y, m, d} integers (no Date objects, so no time-zone or DST effects).
 * Days outside [min, max] are disabled. "Today" is read when the panel opens, which only happens
 * after a tap, so the static web export never contains a build-time date.
 *
 * Keyboard (web): Tab reaches every day, arrow keys move by day and week, Escape closes. Focus
 * starts on the selected day and returns to the field when the panel closes.
 */
export function DatePickerPanel({
  label,
  value,
  min,
  max,
  openAt,
  onSelect,
  onClose,
  focusFirstDay = false,
}: PanelProps) {
  const selected = parseIsoParts(value);
  const [today] = useState(() => todayParts(new Date()));
  const [view, setView] = useState(() => {
    const start = selected ?? openAt ?? today;
    return monthOf(clamp(start, min, max));
  });
  const dayRefs = useRef(new Map<string, { focus?: () => void } | null>());
  const pendingFocus = useRef<string | null>(null);
  const isWeb = Platform.OS === 'web';

  const focusDay = (key: string) => dayRefs.current.get(key)?.focus?.();

  // Focus the selected day (else the first selectable one) when the panel opens, and a day that a
  // key press moved to once its month has rendered.
  useEffect(() => {
    if (!isWeb) return;
    const usable = selected && compareParts(selected, min) >= 0 && compareParts(selected, max) <= 0;
    const firstShown = clamp({ ...view, d: 1 }, min, max);
    const target =
      pendingFocus.current ??
      (focusFirstDay && !usable
        ? formatIsoParts(firstShown)
        : selected && monthAllowed(selected.y, selected.m, min, max)
          ? formatIsoParts(selected)
          : null);
    pendingFocus.current = null;
    if (target) focusDay(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open and on month changes
  }, [view.y, view.m]);

  const shift = (months: number) => {
    const index = view.y * 12 + (view.m - 1) + months;
    setView({ y: Math.floor(index / 12), m: (index % 12) + 1 });
  };
  const canShift = (months: number) => {
    const index = view.y * 12 + (view.m - 1) + months;
    return monthAllowed(Math.floor(index / 12), (index % 12) + 1, min, max);
  };

  const onDayKey = (e: KeyDownEvent, day: IsoParts) => {
    const key = e.nativeEvent?.key;
    const delta =
      key === 'ArrowLeft'
        ? -1
        : key === 'ArrowRight'
          ? 1
          : key === 'ArrowUp'
            ? -7
            : key === 'ArrowDown'
              ? 7
              : 0;
    if (!delta) return;
    e.preventDefault?.();
    const next = clamp(addDays(day, delta), min, max);
    pendingFocus.current = formatIsoParts(next);
    if (next.y !== view.y || next.m !== view.m) setView(monthOf(next));
    else focusDay(formatIsoParts(next));
  };

  const offset = (weekdayOf({ ...view, d: 1 }) + 6) % 7; // Monday first
  const total = daysInMonth(view.y, view.m);
  const cells: (number | null)[] = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: total }, (_, i) => i + 1),
  ];

  return (
    <View
      role="group"
      accessibilityLabel={`Calendar for ${label}`}
      aria-label={`Calendar for ${label}`}
      style={styles.panel}
      onKeyDown={(e) => {
        if (e.nativeEvent?.key === 'Escape') {
          e.stopPropagation?.();
          // Marks the key as used, so a dialog around the form does not close as well.
          e.preventDefault?.();
          onClose();
        }
      }}
    >
      <View style={styles.header}>
        <NavButton
          label="Previous year"
          glyph="«"
          disabled={!canShift(-12)}
          onPress={() => shift(-12)}
        />
        <NavButton
          label="Previous month"
          glyph="‹"
          disabled={!canShift(-1)}
          onPress={() => shift(-1)}
        />
        <Text
          variant="label"
          style={styles.title}
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
        >
          {`${MONTH_NAMES[view.m - 1]} ${view.y}`}
        </Text>
        <NavButton label="Next month" glyph="›" disabled={!canShift(1)} onPress={() => shift(1)} />
        <NavButton label="Next year" glyph="»" disabled={!canShift(12)} onPress={() => shift(12)} />
      </View>

      <View style={styles.weekdays} aria-hidden importantForAccessibility="no-hide-descendants">
        {WEEKDAY_HEADERS.map((name) => (
          <Text key={name} variant="caption" color="muted" style={styles.weekday}>
            {name}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {cells.map((dayOfMonth, index) => {
          if (dayOfMonth === null) return <View key={`blank-${index}`} style={styles.cell} />;
          const day = { y: view.y, m: view.m, d: dayOfMonth };
          const key = formatIsoParts(day);
          const disabled = compareParts(day, min) < 0 || compareParts(day, max) > 0;
          const isSelected = selected !== null && compareParts(day, selected) === 0;
          const isToday = compareParts(day, today) === 0;
          const description = [
            formatLongDate(day),
            isSelected ? 'selected' : null,
            isToday ? 'today' : null,
            disabled ? 'not available' : null,
          ]
            .filter(Boolean)
            .join(', ');
          return (
            <View key={key} style={styles.cell}>
              <Pressable
                ref={(node) => {
                  dayRefs.current.set(key, node);
                }}
                accessibilityRole="button"
                accessibilityLabel={description}
                accessibilityState={{ selected: isSelected, disabled }}
                disabled={disabled}
                onPress={() => onSelect(key)}
                onKeyDown={(e) => onDayKey(e, day)}
                style={({ pressed }) => [
                  styles.day,
                  isToday && !isSelected && styles.today,
                  isSelected && styles.daySelected,
                  pressed && !disabled && !isSelected && styles.pressed,
                  disabled && styles.dayDisabled,
                ]}
              >
                <Text
                  variant="label"
                  color={isSelected ? 'onPrimary' : disabled ? 'muted' : 'text'}
                  style={disabled ? styles.dayTextDisabled : undefined}
                >
                  {dayOfMonth}
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close calendar"
        onPress={onClose}
        style={({ pressed }) => [styles.close, pressed && styles.pressed]}
      >
        <Text variant="label" color="primary">
          Close
        </Text>
      </Pressable>
    </View>
  );
}

function NavButton({
  label,
  glyph,
  disabled,
  onPress,
}: {
  label: string;
  glyph: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.nav,
        pressed && styles.pressed,
        disabled && styles.navDisabled,
      ]}
    >
      <Text variant="heading" color="primary" aria-hidden>
        {glyph}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  calendarButton: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  pressed: { opacity: 0.6 },
  panel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.sm,
    gap: spacing.xs,
    width: '100%',
    maxWidth: 7 * 48 + 2 * spacing.sm,
    alignSelf: 'center',
  },
  header: { flexDirection: 'row', alignItems: 'center' },
  title: { flex: 1, textAlign: 'center' },
  nav: {
    width: 40,
    height: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  navDisabled: { opacity: 0.3, cursor: 'auto' },
  weekdays: { flexDirection: 'row' },
  weekday: { width: `${100 / 7}%`, textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  day: {
    // Shrinks with its cell in a narrow container, rather than overlapping its neighbours.
    width: '100%',
    maxWidth: 40,
    height: 40,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  today: { borderColor: colors.primary },
  daySelected: { backgroundColor: colors.primary },
  dayDisabled: { cursor: 'auto' },
  dayTextDisabled: { opacity: 0.4 },
  close: {
    minHeight: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
});
