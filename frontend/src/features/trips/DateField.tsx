import { useEffect, useRef, useState, type ComponentRef, type Ref } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type KeyDownEvent,
  type TextInputInstance,
} from 'react-native';

import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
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
import { formatDateRange, formatLongDate, formatShortDate, MONTH_NAMES } from './format';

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
          aria-expanded={calendarOpen}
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
  /** Web: also put the focus on `openAt` (not on the month's first day) when nothing is selected. */
  focusOpenAt?: boolean;
  /** Days to mark, e.g. the trip's. Marking only: they restrict and select nothing. */
  highlight?: { start: IsoParts; end: IsoParts; label: string } | null;
  /** A short line under the days, e.g. why some cannot be chosen. */
  note?: string | null;
  onSelect: (iso: string) => void;
  onClose: () => void;
};

const WEEKDAY_HEADERS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
/** Below this panel width the month's name takes its own line, above the four arrows. */
export const STACKED_HEADER_BELOW = 300;
/** Below this panel width the panel gives its side padding to the day cells. */
export const TIGHT_PANEL_BELOW = 260;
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
 * Keyboard (web): Tab reaches every day, arrow keys move by day and week, Escape closes. When the
 * panel opens, focus starts on the selected day, or on the first day that can be chosen when there
 * is none, and the page scrolls only as far as needed to show the panel from its month downwards.
 * Giving the focus back on close is the parent's part.
 *
 * Size: the arrows and rows are 44 high. Seven day columns cannot all be 44 wide on a narrow phone:
 * a cell is about 38 wide in a dialog at 320, and about 33 inside an activity card (still above the
 * 24 of WCAG 2.2 AA).
 */
export function DatePickerPanel({
  label,
  value,
  min,
  max,
  openAt,
  focusOpenAt = false,
  highlight,
  note,
  onSelect,
  onClose,
}: PanelProps) {
  // Unknown (0) until measured: drawn as on a wide screen.
  const [width, setWidth] = useState(0);
  const stacked = width > 0 && width < STACKED_HEADER_BELOW;
  const tight = width > 0 && width < TIGHT_PANEL_BELOW;
  const opened = useRef(false);
  const selected = parseIsoParts(value);
  const [today] = useState(() => todayParts(new Date()));
  const [view, setView] = useState(() => {
    const start = selected ?? openAt ?? today;
    return monthOf(clamp(start, min, max));
  });
  const dayRefs = useRef(
    new Map<string, { focus?: (options?: { preventScroll: boolean }) => void } | null>(),
  );
  const panelRef = useRef<ComponentRef<typeof View>>(null);
  const pendingFocus = useRef<string | null>(null);
  const isWeb = Platform.OS === 'web';

  const focusDay = (key: string, options?: { preventScroll: boolean }) =>
    dayRefs.current.get(key)?.focus?.(options);

  // On opening, focus the selected day, else the first selectable one. Afterwards focus moves only
  // to a day that a key press moved to, once its month has rendered: changing month with the arrow
  // buttons leaves the focus on the button.
  useEffect(() => {
    if (!isWeb) return;
    let target = pendingFocus.current;
    // On opening the scrolling is left to the effect below, which knows the panel's final size.
    const opening = !opened.current;
    if (opening) {
      opened.current = true;
      const usable =
        selected && compareParts(selected, min) >= 0 && compareParts(selected, max) <= 0;
      const near = focusOpenAt && openAt?.y === view.y && openAt.m === view.m;
      target = formatIsoParts(
        usable ? selected : clamp(near ? openAt : { ...view, d: 1 }, min, max),
      );
    }
    pendingFocus.current = null;
    if (target) focusDay(target, opening ? { preventScroll: true } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open and on month changes
  }, [view.y, view.m]);

  // Web, once the panel is measured (a narrow one grows a line): "nearest" does not move a panel
  // already in view, and brings the top of one taller than the space to the top, so the month and
  // its arrows are never what is cut off. The focused day is then kept in view as well.
  const measured = width > 0;
  useEffect(() => {
    if (!isWeb || !measured) return;
    const panel = panelRef.current as unknown as Element | null;
    panel?.scrollIntoView?.({ block: 'nearest' });
    const active = panel?.ownerDocument?.activeElement;
    if (active && panel?.contains(active)) active.scrollIntoView?.({ block: 'nearest' });
  }, [isWeb, measured]);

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

  const title = (
    <Text
      variant="label"
      style={stacked ? styles.titleStacked : styles.title}
      accessibilityRole="header"
      aria-level={3}
      accessibilityLiveRegion="polite"
    >
      {`${MONTH_NAMES[view.m - 1]} ${view.y}`}
    </Text>
  );

  return (
    <View
      ref={panelRef}
      role="group"
      accessibilityLabel={`Calendar for ${label}`}
      aria-label={`Calendar for ${label}`}
      style={[styles.panel, tight && styles.panelTight]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onKeyDown={(e) => {
        if (e.nativeEvent?.key === 'Escape') {
          e.stopPropagation?.();
          // Marks the key as used, so a dialog around the form does not close as well.
          e.preventDefault?.();
          onClose();
        }
      }}
    >
      {stacked ? title : null}
      <View style={styles.header}>
        <IconButton
          label="Previous year"
          glyph="«"
          inactive={!canShift(-12)}
          onPress={() => shift(-12)}
        />
        <IconButton
          label="Previous month"
          glyph="‹"
          inactive={!canShift(-1)}
          onPress={() => shift(-1)}
        />
        {stacked ? <View style={styles.spacer} /> : title}
        <IconButton label="Next month" glyph="›" inactive={!canShift(1)} onPress={() => shift(1)} />
        <IconButton
          label="Next year"
          glyph="»"
          inactive={!canShift(12)}
          onPress={() => shift(12)}
        />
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
          const marked =
            !!highlight &&
            compareParts(day, highlight.start) >= 0 &&
            compareParts(day, highlight.end) <= 0;
          const description = [
            formatLongDate(day),
            isSelected ? 'selected' : null,
            isToday ? 'today' : null,
            marked ? highlight.label.toLowerCase() : null,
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
                // A day is a button: "pressed" is how a button says it is the chosen one.
                {...(isSelected ? { 'aria-pressed': true } : {})}
                {...(isToday ? { 'aria-current': 'date' as const } : {})}
                disabled={disabled}
                onPress={() => onSelect(key)}
                onKeyDown={(e) => onDayKey(e, day)}
                style={({ pressed }) => [
                  styles.day,
                  marked && !isSelected && styles.marked,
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

      {highlight ? (
        <View style={styles.legend}>
          <View style={[styles.swatch, styles.marked]} aria-hidden />
          <Text variant="caption" color="muted" style={styles.legendText}>
            {`${highlight.label}: ${formatDateRange(
              formatIsoParts(highlight.start),
              formatIsoParts(highlight.end),
            )}`}
          </Text>
        </View>
      ) : null}
      {note ? (
        <Text variant="caption" color="muted" style={styles.note}>
          {note}
        </Text>
      ) : null}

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
  titleStacked: { textAlign: 'center', paddingTop: spacing.xs },
  spacer: { flex: 1 },
  panelTight: { paddingHorizontal: spacing.xs },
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
  marked: { backgroundColor: colors.primarySoft },
  today: { borderColor: colors.primary },
  legend: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  swatch: { width: 12, height: 12, borderRadius: radii.pill },
  legendText: { flexShrink: 1 },
  note: { textAlign: 'center', paddingHorizontal: spacing.xs },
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
