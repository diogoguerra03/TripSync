import { useState } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { colors, focusRing, radii, spacing, useLayout } from '@/theme';

import { SECTIONS, type Section } from './sections';
import { SECTION_ICONS } from './TripNav';

/** Every section but the Overview, in the order of the tabs and the bar. */
const LINKS = SECTIONS.filter((entry) => entry.value !== 'overview');

/** Window width from which the five fit side by side with their labels whole. */
const ONE_ROW_FROM = 1100;

/**
 * The Overview's ways into the rest of the trip, below its summary. On phones two of them
 * (Checklists, Members) are otherwise one step away, under More. Each one opens its section the
 * way the tabs and the bar do (the address changes in place, so Back still leaves the trip).
 * Nothing here is counted or fetched: a label, an icon and where it goes.
 */
export function TripSectionLinks({ onOpen }: { onOpen: (section: Section) => void }) {
  const { isWide } = useLayout();
  // Read only on wide screens, which exist only after hydration (`isWide`).
  const { width } = useWindowDimensions();
  const link = (entry: (typeof LINKS)[number], index: number) => (
    <SectionLink
      key={entry.value}
      section={entry.value}
      label={entry.label}
      wide={isWide}
      first={index === 0}
      onOpen={onOpen}
    />
  );
  // Wide: rows of equal tiles (five, or three then two on a tablet), a short row padded so its
  // tiles keep the width of the others. Phones: one card, a row per section.
  const columns = width >= ONE_ROW_FROM ? LINKS.length : 3;
  const rows = isWide
    ? Array.from({ length: Math.ceil(LINKS.length / columns) }, (_, row) =>
        LINKS.slice(row * columns, row * columns + columns),
      )
    : [];
  return (
    <View style={styles.group} testID="trip-section-links">
      <SectionHeader title="Sections" />
      {isWide ? (
        <View style={styles.rows}>
          {rows.map((row, r) => (
            <View key={r} style={styles.row}>
              {row.map((entry, i) => link(entry, r * columns + i))}
              {Array.from({ length: columns - row.length }, (_, i) => (
                <View key={`pad-${i}`} style={styles.pad} />
              ))}
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.card}>{LINKS.map(link)}</View>
      )}
    </View>
  );
}

function SectionLink({
  section,
  label,
  wide,
  first,
  onOpen,
}: {
  section: Section;
  label: string;
  wide: boolean;
  first: boolean;
  onOpen: (section: Section) => void;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      // Not just "Itinerary": on phones the trip's bar has a button of that name, and the tabs of
      // wide screens are named so too. This one says where it leads from here.
      accessibilityLabel={`Go to ${label}`}
      onPress={() => onOpen(section)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.link,
        wide ? styles.linkWide : !first && styles.divided,
        pressed && styles.pressed,
        focused && Platform.OS !== 'web' && styles.focused,
      ]}
    >
      <View style={styles.icon}>
        <Icon name={SECTION_ICONS[section]} size={20} color={colors.primary} />
      </View>
      <Text variant="label" numberOfLines={1} style={styles.label}>
        {label}
      </Text>
      <Icon name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  rows: { gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.md },
  pad: { flex: 1 },
  link: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    backgroundColor: colors.surface,
    cursor: 'pointer',
  },
  linkWide: {
    flex: 1,
    minWidth: 0,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
  },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  pressed: { backgroundColor: colors.surfaceMuted },
  focused: focusRing,
  icon: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { flex: 1, minWidth: 0 },
});
