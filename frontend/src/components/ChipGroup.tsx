import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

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
};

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
  return (
    <View
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      accessibilityLabel={label}
      style={tabs ? styles.tabs : segmented ? styles.segments : styles.group}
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
            style={[
              tabs ? styles.tab : segmented ? styles.segment : styles.chip,
              selected &&
                (tabs ? styles.tabSelected : segmented ? styles.segmentSelected : styles.selected),
              disabled && styles.disabled,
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
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: MIN_TOUCH,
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
});
