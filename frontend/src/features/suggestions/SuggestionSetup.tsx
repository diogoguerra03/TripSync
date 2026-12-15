import { StyleSheet, View } from 'react-native';

import { MAX_DATES, MAX_INTERESTS, INTERESTS, type Interest, type Pace } from '@/api/suggestions';
import { ChipGroup } from '@/components/ChipGroup';
import { Text } from '@/components/Text';
import { formatShortDate } from '@/features/trips/format';
import { spacing } from '@/theme';

import {
  DATES_FULL_REASON,
  INTERESTS_FULL_REASON,
  INTEREST_LABELS,
  PACE_OPTIONS,
  countLabel,
  maxLine,
} from './suggestionLogic';
import { ToggleChip } from './ToggleChip';

type Props = {
  /** Every day of the trip, in order. */
  days: readonly string[];
  dates: readonly string[];
  pace: Pace;
  interests: readonly Interest[];
  /** A request is running: nothing can be changed. */
  disabled: boolean;
  onDates: (dates: string[]) => void;
  onPace: (pace: Pace) => void;
  onInterests: (interests: Interest[]) => void;
};

const withoutYear = (iso: string) => (formatShortDate(iso) ?? iso).replace(/ \d{4}$/, '');

/** Toggles `value` in `list`, keeping `order`. */
function toggled<T extends string>(list: readonly T[], value: T, order: readonly T[]): T[] {
  const next = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  return order.filter((v) => next.includes(v));
}

/** What to ask for: which days, how full they are and what the places should be. Asks nothing yet. */
export function SuggestionSetup({
  days,
  dates,
  pace,
  interests,
  disabled,
  onDates,
  onPace,
  onInterests,
}: Props) {
  const datesFull = dates.length >= MAX_DATES;
  const interestsFull = interests.length >= MAX_INTERESTS;
  return (
    <View style={styles.stack}>
      <View role="group" aria-labelledby="suggest-days" style={styles.group}>
        <View style={styles.heading}>
          <Text variant="label" nativeID="suggest-days" id="suggest-days">
            Days
          </Text>
          <Text
            variant="caption"
            color="muted"
            nativeID="suggest-days-note"
            id="suggest-days-note"
            accessibilityLiveRegion="polite"
          >
            {datesFull
              ? `${dates.length} of ${MAX_DATES} selected. Deselect a day to choose another.`
              : `${dates.length} of up to ${MAX_DATES} selected`}
          </Text>
        </View>
        <View style={styles.chips}>
          {days.map((date, index) => {
            const on = dates.includes(date);
            return (
              <ToggleChip
                key={date}
                label={withoutYear(date)}
                accessibilityLabel={`Day ${index + 1}, ${formatShortDate(date) ?? date}`}
                selected={on}
                // Only a day that would be a fourth is out of reach; a chosen one can always go.
                disabled={disabled || (datesFull && !on)}
                disabledReason={DATES_FULL_REASON}
                reasonId="suggest-days-note"
                onToggle={() => onDates(toggled(dates, date, days))}
              />
            );
          })}
        </View>
      </View>

      <View style={styles.group}>
        <Text variant="label">Pace</Text>
        <ChipGroup
          label="Pace"
          kind="choice"
          options={PACE_OPTIONS}
          value={pace}
          onChange={onPace}
          disabled={disabled}
          quiet
        />
      </View>

      <View role="group" aria-labelledby="suggest-interests" style={styles.group}>
        <View style={styles.heading}>
          <Text variant="label" nativeID="suggest-interests" id="suggest-interests">
            Interests
          </Text>
          <Text
            variant="caption"
            color="muted"
            nativeID="suggest-interests-note"
            id="suggest-interests-note"
            accessibilityLiveRegion="polite"
          >
            {interestsFull
              ? `${interests.length} of ${MAX_INTERESTS} selected. Deselect one to choose another.`
              : `${countLabel(interests.length, 'interest', 'interests')} selected (1 to ${MAX_INTERESTS})`}
          </Text>
        </View>
        <View style={styles.chips}>
          {INTERESTS.map((interest) => {
            const on = interests.includes(interest);
            return (
              <ToggleChip
                key={interest}
                label={INTEREST_LABELS[interest]}
                selected={on}
                disabled={disabled || (interestsFull && !on)}
                disabledReason={INTERESTS_FULL_REASON}
                reasonId="suggest-interests-note"
                onToggle={() => onInterests(toggled(interests, interest, INTERESTS))}
              />
            );
          })}
        </View>
      </View>

      <Text variant="caption" color="muted">
        {maxLine(dates.length, pace)} Nothing is added until you confirm.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  group: { gap: spacing.sm },
  heading: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: spacing.md,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
