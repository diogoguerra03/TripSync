import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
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
  /** `by` is 'arrow' for a radio group moved through with the arrow keys. */
  onChange: (value: T, by?: 'arrow') => void;
  disabled?: boolean;
  /** When they do not fit, the row scrolls sideways; the selected one is kept in sight. */
  scroll?: boolean;
  /** `segmented` only: the segments share the whole width, however narrow. */
  fill?: boolean;
  /** `choice` only: unselected pills in a neutral outline; the selected one keeps its fill. */
  quiet?: boolean;
  /**
   * `segmented` only: lighter pills (a 32 px shape each, no track) for a control that sits among
   * actions. The pressable around each is still 44 px high: only what is drawn is smaller.
   */
  dense?: boolean;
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
  fill = false,
  quiet = false,
  dense = false,
}: ChipGroupProps<T>) {
  const tabs = kind === 'tabs';
  const segmented = kind === 'segmented';
  const lean = segmented && dense;
  const choice: boolean = kind === 'choice';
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
  // A layout report can come late, through a handler of an earlier render (react-native-web takes
  // the handler, then measures): what is chosen is read when it arrives, not when it was made.
  const latest = useRef({ value, reveal });
  useLayoutEffect(() => {
    latest.current = { value, reveal };
  }, [value, reveal]);
  const row = (
    <View
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      accessibilityLabel={label}
      style={[
        tabs
          ? styles.tabs
          : lean
            ? styles.leanSegments
            : segmented
              ? styles.segments
              : styles.group,
        scroll && styles.scrolling,
      ]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const content = (
          <>
            {option.icon ? (
              <Icon
                name={option.icon}
                size={16}
                color={selected && choice ? colors.onPrimary : colors.primary}
              />
            ) : null}
            <Text
              variant="label"
              style={(choice || fill) && styles.chipText}
              color={
                !choice
                  ? selected
                    ? 'primary'
                    : 'muted'
                  : selected
                    ? 'onPrimary'
                    : quiet
                      ? 'text'
                      : 'primary'
              }
            >
              {option.label}
            </Text>
          </>
        );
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
                    if (option.value === latest.current.value) latest.current.reveal();
                  }
                : undefined
            }
            style={[
              tabs
                ? styles.tab
                : lean
                  ? styles.leanTarget
                  : segmented
                    ? styles.segment
                    : styles.chip,
              selected &&
                !lean &&
                (tabs ? styles.tabSelected : segmented ? styles.segmentSelected : styles.selected),
              quiet && kind === 'choice' && !selected && styles.quietChip,
              disabled && styles.disabled,
              scroll && styles.unshrunk,
              fill && styles.filling,
            ]}
          >
            {lean ? (
              <View style={[styles.leanShape, selected && styles.leanSelected]}>{content}</View>
            ) : (
              content
            )}
          </Pressable>
        );
      })}
    </View>
  );
  if (!scroll) return row;
  return (
    // The line under the tabs is the frame's, so that it stays where it is while they move.
    <View
      style={tabs ? styles.frame : styles.pillFrame}
      onLayout={(event) => setRoom(event.nativeEvent.layout.width)}
    >
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(event) => {
          offset.current = event.nativeEvent.contentOffset.x;
        }}
        contentContainerStyle={[styles.track, !tabs && styles.pillTrack]}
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
  quietChip: { borderColor: colors.borderStrong },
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
  // Dense: the pressable is the 44 px target, the shape inside is what is seen.
  leanSegments: { flexDirection: 'row', gap: spacing.xs },
  leanTarget: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    justifyContent: 'center',
    cursor: 'pointer',
  },
  leanShape: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  leanSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  // An outline as well as the white fill: the fill alone barely differs from the track.
  segmentSelected: { backgroundColor: colors.surface, borderColor: colors.primary },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  frame: { borderBottomWidth: 1, borderBottomColor: colors.border },
  track: { flexGrow: 1 },
  scrolling: { borderBottomWidth: 0, flexGrow: 1, flexWrap: 'nowrap' },
  // Room for the focus outline, which the scroll view would otherwise cut.
  pillTrack: { padding: spacing.xs },
  // Takes that room back at the sides, so the first pill lines up with what is above and below.
  pillFrame: { marginHorizontal: -spacing.xs },
  filling: { flexGrow: 1, flexShrink: 1, minWidth: 0, paddingHorizontal: spacing.xs },
  unshrunk: { flexShrink: 0 },
});
