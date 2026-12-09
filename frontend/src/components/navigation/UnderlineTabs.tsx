import { useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { useRovingFocus } from '@/components/useRovingFocus';
import { colors, DISABLED_OPACITY, MIN_TOUCH, spacing } from '@/theme';

import { useGlide } from './useGlide';

export type UnderlineTab<T extends string> = {
  value: T;
  label: string;
  /** The tab's own element id, for its panel to be named by. */
  id?: string;
  /** The id of the panel it shows, once that panel exists. */
  panelId?: string;
};

type Props<T extends string> = {
  /** Names the tab list. */
  label: string;
  options: readonly UnderlineTab<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  testID?: string;
};

type Place = { x: number; y: number; width: number; height: number };

/** Thickness of the line under the selected tab. */
const LINE = 3;
/** The line is drawn at this width and scaled to the tab's: only transforms are animated. */
const BASE = 100;

/**
 * The tab row of wide screens: every tab visible (they wrap rather than scroll or clip), the
 * selected one in teal with a line under it that glides from tab to tab. A tab list on the web
 * (one tab stop; the arrows, Home and End move; Enter or Space shows the panel; see
 * `useRovingFocus`).
 *
 * The line is one element moved with `translateX` and stretched with `scaleX` (`useGlide`), both
 * transforms; it is drawn once the tabs have been measured, already under the selected one.
 */
export function UnderlineTabs<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  testID,
}: Props<T>) {
  const roving = useRovingFocus({
    values: options.map((option) => option.value),
    selected: value,
    onSelect: onChange,
    kind: 'tab',
    disabled,
  });
  const [places, setPlaces] = useState<Partial<Record<T, Place>>>({});
  const place = places[value];
  // A tab that wrapped onto another row, or a different width of the row: placed, not glided.
  const layout = place ? `${place.y}:${options.length}` : null;
  const x = useGlide(place ? place.x + place.width / 2 - BASE / 2 : null, layout);
  const scale = useGlide(place ? place.width / BASE : null, layout);

  return (
    <View
      role="tablist"
      aria-label={label}
      accessibilityLabel={label}
      style={styles.row}
      testID={testID}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            role="tab"
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected, disabled }}
            aria-selected={selected}
            id={option.id}
            {...(option.panelId ? { 'aria-controls': option.panelId } : {})}
            disabled={disabled}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            {...roving(option.value)}
            onLayout={(event) => {
              const { x: left, y, width, height } = event.nativeEvent.layout;
              setPlaces((current) => {
                const old = current[option.value];
                if (old && old.x === left && old.y === y && old.width === width) return current;
                return { ...current, [option.value]: { x: left, y, width, height } };
              });
            }}
            style={[styles.tab, disabled && styles.disabled]}
          >
            <Text variant="label" color={selected ? 'onPrimarySoft' : 'muted'}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
      {place ? (
        <Animated.View
          aria-hidden
          pointerEvents="none"
          testID={testID ? `${testID}-indicator` : undefined}
          style={[
            styles.line,
            { top: place.y + place.height - LINE },
            { transform: [{ translateX: x }, { scaleX: scale }] },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  tab: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  line: {
    position: 'absolute',
    left: 0,
    width: BASE,
    height: LINE,
    backgroundColor: colors.primary,
  },
});
