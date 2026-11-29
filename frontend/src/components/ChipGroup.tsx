import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useRovingFocus } from '@/components/useRovingFocus';
import { colors, DISABLED_OPACITY, MIN_TOUCH, radii, spacing } from '@/theme';

export type Chip<T extends string> = {
  value: T;
  label: string;
  /** Spoken name when the label alone is ambiguous. */
  accessibilityLabel?: string;
  icon?: ComponentProps<typeof Icon>['name'];
  /** A tab's own element id, for the panel to be named by. */
  id?: string;
  /** The id of the panel a tab shows, once that panel exists. */
  panelId?: string;
};

type ChipGroupProps<T extends string> = {
  /** Names the group for assistive technology. */
  label: string;
  /** `tabs` switch what is shown; `choice` picks a value; `segmented` filters one list. */
  kind: 'tabs' | 'choice' | 'segmented';
  options: Chip<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Tabs only: when they do not fit, the row scrolls sideways; the selected one is kept in sight. */
  scroll?: boolean;
};

/** How much of the next tab is left in sight beyond the selected one. */
const TAB_PEEK = 24;

/**
 * A row of options, one of them selected. A `choice` is drawn as pills that wrap on narrow screens;
 * `tabs` as a tab bar with the selected one underlined; `segmented` as a compact switch in a track.
 * `choice` and `segmented` are radio groups. On the web the group is one tab stop and the arrows
 * move inside it (see `useRovingFocus`).
 */
export function ChipGroup<T extends string>({
  label,
  kind,
  options,
  value,
  onChange,
  disabled = false,
  scroll = false,
}: ChipGroupProps<T>) {
  const tabs = kind === 'tabs';
  const segmented = kind === 'segmented';
  const roving = useRovingFocus({
    values: options.map((option) => option.value),
    selected: value,
    onSelect: onChange,
    kind: tabs ? 'tab' : 'radio',
    disabled,
  });
  const scroller = useRef<ScrollViewInstance>(null);
  /** Where each tab is in the row, and how wide the room is: to bring the selected one into sight. */
  const places = useRef(new Map<string, { x: number; width: number }>());
  const [room, setRoom] = useState(0);
  /** How far the row is scrolled, as it last said. */
  const offset = useRef(0);
  const reveal = useCallback(() => {
    const place = places.current.get(value);
    if (!place || room <= 0) return;
    // Only as far as needed, so that the row stays put while the selected tab can be seen, with
    // a little of the neighbour beyond it to say there is more.
    const first = Math.max(0, place.x + place.width + TAB_PEEK - room);
    const last = Math.max(0, place.x - TAB_PEEK);
    const x = Math.min(Math.max(offset.current, first), last);
    if (x === offset.current) return;
    offset.current = x;
    scroller.current?.scrollTo({ x, animated: false });
  }, [value, room]);
  useEffect(reveal, [reveal]);
  const row = (
    <View
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      accessibilityLabel={label}
      style={[
        tabs ? styles.tabs : segmented ? styles.segments : styles.group,
        scroll && styles.scrolling,
      ]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            role={tabs ? 'tab' : 'radio'}
            accessibilityRole={tabs ? 'tab' : 'radio'}
            accessibilityLabel={option.accessibilityLabel ?? option.label}
            accessibilityState={
              tabs ? { selected, disabled } : { selected, checked: selected, disabled }
            }
            aria-selected={tabs ? selected : undefined}
            aria-checked={tabs ? undefined : selected}
            id={option.id}
            {...(option.panelId ? { 'aria-controls': option.panelId } : {})}
            disabled={disabled}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            {...roving(option.value)}
            onLayout={
              scroll
                ? (event) => {
                    const { x, width } = event.nativeEvent.layout;
                    places.current.set(option.value, { x, width });
                    if (option.value === value) reveal();
                  }
                : undefined
            }
            style={[
              tabs ? styles.tab : segmented ? styles.segment : styles.chip,
              selected &&
                (tabs ? styles.tabSelected : segmented ? styles.segmentSelected : styles.selected),
              disabled && styles.disabled,
              scroll && styles.unshrunk,
            ]}
          >
            {option.icon ? (
              <Icon
                name={option.icon}
                size={16}
                color={selected && kind === 'choice' ? colors.onPrimary : colors.primary}
              />
            ) : null}
            <Text
              variant="label"
              style={kind === 'choice' && styles.chipText}
              color={
                kind !== 'choice'
                  ? selected
                    ? 'primary'
                    : 'muted'
                  : selected
                    ? 'onPrimary'
                    : 'primary'
              }
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
  if (!scroll) return row;
  return (
    // The line under the tabs is the frame's, so that it stays where it is while they move.
    <View style={styles.frame} onLayout={(event) => setRoom(event.nativeEvent.layout.width)}>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.x;
        }}
        contentContainerStyle={styles.track}
      >
        {row}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: MIN_TOUCH,
    // A long label (somebody's name) wraps inside its pill instead of widening the page.
    maxWidth: '100%',
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    cursor: 'pointer',
  },
  chipText: { flexShrink: 1, minWidth: 0 },
  selected: { backgroundColor: colors.primary },
  tabs: {
    flexDirection: 'row',
    gap: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tab: {
    minHeight: MIN_TOUCH,
    // Shrinks, so that several tabs still fit on a narrow phone.
    minWidth: 88,
    flexShrink: 1,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginBottom: -1,
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
    cursor: 'pointer',
  },
  tabSelected: { borderBottomColor: colors.primary },
  segments: {
    flexDirection: 'row',
    gap: spacing.xs,
    padding: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceMuted,
  },
  segment: {
    minHeight: MIN_TOUCH,
    minWidth: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    cursor: 'pointer',
  },
  // An outline as well as the white fill: the fill alone barely differs from the track.
  segmentSelected: { backgroundColor: colors.surface, borderColor: colors.primary },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  frame: { borderBottomWidth: 1, borderBottomColor: colors.border },
  track: { flexGrow: 1 },
  scrolling: { borderBottomWidth: 0, flexGrow: 1 },
  unshrunk: { flexShrink: 0 },
});
