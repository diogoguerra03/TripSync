import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { IconButton } from '@/components/IconButton';
import { Text } from '@/components/Text';
import { useRovingFocus } from '@/components/useRovingFocus';
import { parseIsoParts } from '@/features/trips/dates';
import { DatePickerPanel } from '@/features/trips/DateField';
import { formatLongDate, formatShortDate } from '@/features/trips/format';
import { colors, MIN_TOUCH, radii, spacing, useLayout } from '@/theme';

import { dayCountLabel } from './labels';

type DayPickerProps = {
  /** Every day of the trip. */
  days: string[];
  selected: string;
  /** Activities on the plan that day: those that are not cancelled. */
  countFor: (date: string) => number;
  /** Cancelled ones, said apart so that a day of only those is not read as busy. */
  cancelledFor?: (date: string) => number;
  onSelect: (date: string) => void;
  /** The element showing the selected day: the tabs' panel. */
  panelId: string;
};

/** The element id of a day's tab, which names the panel while that day is selected. */
export const dayTabId = (panelId: string, date: string) => `${panelId}-${date}`;

const GAP = spacing.sm;
/** The narrowest a day card gets. */
const MIN_DAY_WIDTH = 76;
const MAX_DAY_WIDTH = 120;
/** How much of the next day shows at the edge, to say there is more. */
const PEEK = 0.4;

/**
 * The width of a day card in a strip that wide: whole days plus part of the next one, or all of
 * them filling the strip when they fit. Unmeasured (0) takes the narrowest.
 */
export function dayWidth(strip: number, count: number): number {
  if (strip <= 0 || count <= 0) return MIN_DAY_WIDTH;
  const whole = Math.max(1, Math.floor(strip / (MIN_DAY_WIDTH + GAP)));
  const fits = count <= whole;
  const width = fits ? (strip - GAP * (count - 1)) / count : (strip - GAP * whole) / (whole + PEEK);
  return Math.floor(Math.min(width, MAX_DAY_WIDTH));
}

/** Where to scroll so that item `index` is seen; null when it already is, whole. */
export function scrollTarget(
  index: number,
  item: number,
  strip: number,
  offset: number,
  count: number,
): number | null {
  const start = index * (item + GAP);
  if (start >= offset && start + item <= offset + strip) return null;
  const content = count * (item + GAP) - GAP;
  return Math.max(0, Math.min(start - (strip - item) / 2, content - strip));
}

/**
 * Moves between the days of a trip on one row: every day in a strip that scrolls sideways (each
 * says its weekday, date and, in a corner, how many activities it has), then a calendar button.
 * Scrolling chooses nothing; a press does. On wide screens arrows at both ends of the strip scroll
 * it and leave the day alone.
 */
export function DayPicker({
  days,
  selected,
  countFor,
  cancelledFor,
  onSelect,
  panelId,
}: DayPickerProps) {
  const { isWide } = useLayout();
  const [calendar, setCalendar] = useState(false);
  const [strip, setStrip] = useState(0);
  /** Whether the strip is at an end, for the arrows. Only that: scrolling must not redraw days. */
  const [ends, setEnds] = useState({ start: true, end: false });
  const offsetRef = useRef(0);
  /** The strip was hidden: where it is now is not known. */
  const lost = useRef(false);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const jump = useRef<ComponentRef<typeof View>>(null);
  const roving = useRovingFocus({ values: days, selected, onSelect, kind: 'tab' });
  const item = dayWidth(strip, days.length);
  const content = days.length * (item + GAP) - GAP;
  const index = Math.max(days.indexOf(selected), 0);
  const min = parseIsoParts(days[0]);
  const max = parseIsoParts(days[days.length - 1]);

  const at = useCallback(
    (x: number) => {
      offsetRef.current = x;
      if (!isWide) return;
      const next = { start: x <= 0, end: x >= content - strip - 1 };
      setEnds((now) => (now.start === next.start && now.end === next.end ? now : next));
    },
    [isWide, content, strip],
  );

  const scrollTo = useCallback(
    (x: number, animated: boolean) => {
      at(x);
      scroller.current?.scrollTo({ x, animated });
    },
    [at],
  );

  const reveal = useCallback(
    (position: number) => {
      const target = scrollTarget(position, item, strip, offsetRef.current, days.length);
      if (target !== null) scrollTo(target, false);
      // Shown again: wherever it was left, it is put where the arrows believe it is.
      else if (lost.current) scrollTo(offsetRef.current, false);
      else at(offsetRef.current);
      lost.current = false;
    },
    [item, strip, days.length, scrollTo, at],
  );

  // The selected day is brought into view when it changes, when the trip's days do, and when the
  // strip is measured again (it was hidden, or the window changed). Never while the user browses.
  const first = days[0];
  useEffect(() => {
    if (strip > 0) reveal(index);
  }, [selected, first, index, strip, reveal]);

  function measure(e: LayoutChangeEvent) {
    const width = e.nativeEvent.layout.width;
    setStrip(width);
    if (width === 0) {
      offsetRef.current = 0;
      lost.current = true;
    }
  }

  const scrolled = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    at(e.nativeEvent.contentOffset.x);

  /** One strip's worth of days, keeping one in common. */
  const page = (step: -1 | 1) => {
    const by = Math.max(item + GAP, strip - item - GAP);
    scrollTo(Math.max(0, Math.min(offsetRef.current + step * by, content - strip)), true);
  };

  /** The calendar is about to go: on the web the focus returns to the button that opened it. */
  function closeCalendar() {
    setCalendar(false);
    if (Platform.OS === 'web') jump.current?.focus();
  }

  return (
    <View style={styles.picker}>
      <View style={styles.row}>
        {isWide ? (
          <IconButton
            label="Earlier days"
            icon="chevron-back"
            iconSize={22}
            inactive={ends.start}
            onPress={() => page(-1)}
          />
        ) : null}
        <ScrollView
          ref={scroller}
          horizontal
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={32}
          onScroll={scrolled}
          onLayout={measure}
          style={styles.strip}
        >
          <View role="tablist" aria-label="Trip days" style={styles.days}>
            {days.map((date, position) => {
              const isSelected = date === selected;
              const count = countFor(date);
              const cancelled = cancelledFor?.(date) ?? 0;
              const parts = parseIsoParts(date);
              const [weekday, day, monthName] = (formatShortDate(date) ?? '').split(' ');
              return (
                <Pressable
                  key={date}
                  role="tab"
                  accessibilityRole="tab"
                  accessibilityLabel={`Day ${position + 1}, ${parts ? formatLongDate(parts) : date}, ${dayCountLabel(count, cancelled)}`}
                  accessibilityState={{ selected: isSelected }}
                  aria-selected={isSelected}
                  id={dayTabId(panelId, date)}
                  {...(isSelected ? { 'aria-controls': panelId } : {})}
                  onPress={() => onSelect(date)}
                  {...roving(date)}
                  style={[styles.day, { width: item }, isSelected && styles.selected]}
                >
                  <Text variant="caption" color={isSelected ? 'onPrimary' : 'muted'}>
                    {weekday}
                  </Text>
                  <Text variant="label" color={isSelected ? 'onPrimary' : 'text'}>
                    {`${day} ${monthName}`}
                  </Text>
                  {count > 0 ? (
                    // How many are planned that day: a small count in the corner.
                    <View style={[styles.count, isSelected && styles.countSelected]}>
                      <Text
                        variant="caption"
                        color={isSelected ? 'primary' : 'onPrimarySoft'}
                        style={styles.countText}
                      >
                        {String(count)}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
        {isWide ? (
          <IconButton
            label="Later days"
            icon="chevron-forward"
            iconSize={22}
            inactive={ends.end}
            onPress={() => page(1)}
          />
        ) : null}
        <IconButton
          ref={jump}
          icon="calendar-outline"
          iconSize={22}
          label="Jump to a date"
          expanded={calendar}
          disclosure
          onPress={() => setCalendar((open) => !open)}
        />
      </View>
      {calendar && min && max ? (
        <DatePickerPanel
          label="trip day"
          value={selected}
          min={min}
          max={max}
          onSelect={(date) => {
            closeCalendar();
            onSelect(date);
            // Also when it is the day already selected, which changes nothing above.
            if (strip > 0) reveal(days.indexOf(date));
          }}
          onClose={closeCalendar}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  strip: { flex: 1, minWidth: 0 },
  // Room for the focus ring, which the scroller would clip.
  days: { flexDirection: 'row', gap: GAP, paddingVertical: 4 },
  day: {
    minHeight: MIN_TOUCH,
    paddingVertical: spacing.xs,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    cursor: 'pointer',
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  count: {
    position: 'absolute',
    top: 3,
    right: 3,
    minWidth: 18,
    paddingHorizontal: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
  },
  countSelected: { backgroundColor: colors.onPrimary },
  countText: { fontSize: 11, lineHeight: 16, fontWeight: '600' },
});
