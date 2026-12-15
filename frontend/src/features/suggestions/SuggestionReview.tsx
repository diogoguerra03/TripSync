import type { ComponentRef, Ref } from 'react';
import { StyleSheet, View, type TextStyle } from 'react-native';

import type { SuggestionDto, SuggestionsDto } from '@/api/suggestions';
import { PER_DAY } from '@/api/suggestions';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { Checkbox } from '@/features/checklists/Checkbox';
import { PlaceAttribution, savedCredits } from '@/features/places/PlaceAttribution';
import { colors, spacing } from '@/theme';

import {
  INTEREST_KIND,
  PART_LABELS,
  RULES_NOTE,
  TIMES_NOTE,
  allIds,
  alsoCalled,
  byPart,
  countLabel,
  coverageNote,
  dayHeading,
  missingInterestsNote,
  sparseNote,
} from './suggestionLogic';

type Props = {
  answer: SuggestionsDto;
  /** Every day of the trip, in order: a day is numbered by its place in the trip, not in this list. */
  tripDays: readonly string[];
  selected: ReadonlySet<string>;
  /** A request is running, or its outcome is not known: the choice cannot change. */
  locked: boolean;
  onToggle: (id: string) => void;
  onAll: (ids: string[]) => void;
  /** Where the focus goes when the list appears. */
  headingRef?: Ref<ComponentRef<typeof View>>;
};

/** A long name with no break opportunity must wrap instead of widening the dialog. */
const wrapAnywhere = { overflowWrap: 'anywhere' } as unknown as TextStyle;

/**
 * The suggestions of one answer, by day and part of the day, each with a box to keep or leave it.
 * The notes say what limits the list; nothing here has a price, an opening hour or a duration,
 * because nothing of the kind is known.
 */
export function SuggestionReview({
  answer,
  tripDays,
  selected,
  locked,
  onToggle,
  onAll,
  headingRef,
}: Props) {
  const ids = allIds(answer);
  const total = ids.length;
  const everything = selected.size === total;
  const max = answer.days.length * PER_DAY[answer.pace];
  const notes = [
    coverageNote(answer.landmarkCoverage, answer.landmarksMayBeIncomplete),
    missingInterestsNote(answer.interestsWithoutCandidates),
    answer.fewerThanRequested ? sparseNote(total, max) : null,
  ].filter((n): n is string => n !== null);
  const credits = savedCredits(
    answer.days.flatMap((d) => d.suggestions.map((s) => s.location.attribution)),
  );
  return (
    <View style={styles.stack}>
      <View style={styles.summary}>
        <View ref={headingRef} tabIndex={-1} style={styles.summaryText}>
          <Text variant="heading" accessibilityRole="header" aria-level={3}>
            {countLabel(total, 'suggestion', 'suggestions')}
          </Text>
          <Text variant="caption" color="muted" accessibilityLiveRegion="polite" role="status">
            {`${selected.size} of ${total} selected`}
          </Text>
        </View>
        <Button
          label={everything ? 'Deselect all' : 'Select all'}
          accessibilityLabel={everything ? 'Deselect all suggestions' : 'Select all suggestions'}
          variant="secondary"
          size="compact"
          disabled={locked}
          onPress={() => onAll(everything ? [] : ids)}
        />
      </View>

      {notes.map((note) => (
        <Banner key={note} tone="warning" message={note} compact />
      ))}
      <View style={styles.captions}>
        <Text variant="caption" color="muted">
          {TIMES_NOTE}
        </Text>
        <Text variant="caption" color="muted">
          {RULES_NOTE}
        </Text>
      </View>

      {answer.days.map((day) => (
        <View key={day.date} role="group" style={styles.day}>
          <Text variant="label" accessibilityRole="header" aria-level={4}>
            {dayHeading(day.date, tripDays)}
          </Text>
          {day.suggestions.length === 0 ? (
            <Text variant="caption" color="muted">
              Nothing found for this day.
            </Text>
          ) : (
            byPart(day.suggestions).map(({ part, items }) => (
              <View key={part} style={styles.part}>
                <Text variant="caption" color="muted" style={styles.partLabel}>
                  {PART_LABELS[part]}
                </Text>
                {items.map((suggestion) => (
                  <Row
                    key={suggestion.id}
                    suggestion={suggestion}
                    checked={selected.has(suggestion.id)}
                    locked={locked}
                    onToggle={() => onToggle(suggestion.id)}
                  />
                ))}
              </View>
            ))
          )}
        </View>
      ))}

      {/* Names and places that came from a provider are credited where they are shown. */}
      <PlaceAttribution label="Location data:" credits={credits} touch />
    </View>
  );
}

function Row({
  suggestion,
  checked,
  locked,
  onToggle,
}: {
  suggestion: SuggestionDto;
  checked: boolean;
  locked: boolean;
  onToggle: () => void;
}) {
  const also = alsoCalled(suggestion);
  const kind = INTEREST_KIND[suggestion.interest];
  return (
    <View style={styles.row}>
      <Checkbox
        label={`${suggestion.name}, ${kind}${also ? `, also called ${also}` : ''}`}
        checked={checked}
        disabled={locked}
        onToggle={onToggle}
      >
        <View style={styles.rowText}>
          <Text style={wrapAnywhere}>{suggestion.name}</Text>
          <Text variant="caption" color="muted" style={wrapAnywhere}>
            {also ? `${kind} · ${also}` : kind}
          </Text>
        </View>
      </Checkbox>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.md },
  captions: { gap: 2 },
  summary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.md,
    rowGap: spacing.xs,
  },
  summaryText: { flexGrow: 1, flexShrink: 1, gap: 2 },
  day: {
    gap: spacing.sm,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  part: { gap: spacing.xs },
  partLabel: { textTransform: 'uppercase', letterSpacing: 0.6 },
  row: { flexDirection: 'row' },
  rowText: { flex: 1, minWidth: 0, gap: 2, paddingVertical: spacing.xs },
});
