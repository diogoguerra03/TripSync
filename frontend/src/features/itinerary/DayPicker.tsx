import { useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { IconButton } from '@/components/IconButton';
import { Text } from '@/components/Text';
import { useRovingFocus } from '@/components/useRovingFocus';
import { parseIsoParts } from '@/features/trips/dates';
import { DatePickerPanel } from '@/features/trips/DateField';
import { formatLongDate, formatShortDate } from '@/features/trips/format';
import { colors, MIN_TOUCH, radii, spacing, useLayout } from '@/theme';

import { countLabel } from './labels';

type DayPickerProps = {
  /** Every day of the trip. */
  days: string[];
  selected: string;
  countFor: (date: string) => number;
  onSelect: (date: string) => void;
  /** The element showing the selected day: the tabs' panel. */
  panelId: string;
};

/** The element id of a day's tab, which names the panel while that day is selected. */
export const dayTabId = (panelId: string, date: string) => `${panelId}-${date}`;

/**
 * Moves between the days of a trip. Only a few days around the selected one are drawn (a trip can
 * last a year), with arrows for the neighbours and a calendar to jump anywhere in the trip.
 */
export function DayPicker({ days, selected, countFor, onSelect, panelId }: DayPickerProps) {
  const { isWide } = useLayout();
  const [calendar, setCalendar] = useState(false);
  const index = Math.max(days.indexOf(selected), 0);
  const size = isWide ? 7 : 3;
  const first = Math.max(0, Math.min(index - Math.floor(size / 2), days.length - size));
  const shown = days.slice(first, first + size);
  const min = parseIsoParts(days[0]);
  const max = parseIsoParts(days[days.length - 1]);
  const roving = useRovingFocus({ values: shown, selected, onSelect, kind: 'tab' });
  const jump = useRef<ComponentRef<typeof View>>(null);

  /** The calendar is about to go: on the web the focus returns to the button that opened it. */
  function closeCalendar() {
    setCalendar(false);
    if (Platform.OS === 'web') jump.current?.focus();
  }

  return (
    <View style={styles.picker}>
      <View style={styles.row}>
        <IconButton
          label="Previous day"
          icon="chevron-back"
          iconSize={22}
          inactive={index === 0}
          onPress={() => onSelect(days[index - 1])}
        />
        <View role="tablist" aria-label="Trip days" style={styles.days}>
          {shown.map((date) => {
            const isSelected = date === selected;
            const number = days.indexOf(date) + 1;
            const count = countFor(date);
            const parts = parseIsoParts(date);
            const [weekday, day, month] = (formatShortDate(date) ?? '').split(' ');
            return (
              <Pressable
                key={date}
                role="tab"
                accessibilityRole="tab"
                accessibilityLabel={`Day ${number}, ${parts ? formatLongDate(parts) : date}, ${countLabel(count)}`}
                accessibilityState={{ selected: isSelected }}
                aria-selected={isSelected}
                id={dayTabId(panelId, date)}
                {...(isSelected ? { 'aria-controls': panelId } : {})}
                onPress={() => onSelect(date)}
                {...roving(date)}
                style={[styles.day, isSelected && styles.selected]}
              >
                <Text variant="caption" color={isSelected ? 'onPrimary' : 'muted'}>
                  {weekday}
                </Text>
                <Text variant="label" color={isSelected ? 'onPrimary' : 'text'}>
                  {`${day} ${month}`}
                </Text>
                <Text variant="caption" color={isSelected ? 'onPrimary' : 'muted'}>
                  {count > 0 ? String(count) : '–'}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <IconButton
          label="Next day"
          icon="chevron-forward"
          iconSize={22}
          inactive={index >= days.length - 1}
          onPress={() => onSelect(days[index + 1])}
        />
      </View>
      {days.length > size ? (
        <View style={styles.jump}>
          <Button
            ref={jump}
            expanded={calendar}
            label={calendar ? 'Close calendar view' : 'Jump to a date'}
            variant="secondary"
            onPress={() => setCalendar((open) => !open)}
          />
        </View>
      ) : null}
      {calendar && min && max ? (
        <DatePickerPanel
          label="trip day"
          value={selected}
          min={min}
          max={max}
          onSelect={(date) => {
            closeCalendar();
            onSelect(date);
          }}
          onClose={closeCalendar}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  days: { flex: 1, flexDirection: 'row', gap: spacing.sm },
  day: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH,
    paddingVertical: spacing.sm,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    cursor: 'pointer',
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  jump: { alignSelf: 'flex-start' },
});
