import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { spaceSelects } from '@/components/spaceSelects';
import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

export type Chip<T extends string> = {
  value: T;
  label: string;
  /** Spoken name when the label alone is ambiguous. */
  accessibilityLabel?: string;
  icon?: ComponentProps<typeof Icon>['name'];
};

type ChipGroupProps<T extends string> = {
  /** Names the group for assistive technology. */
  label: string;
  /** `tabs` switch what is shown; `choice` picks a value. */
  kind: 'tabs' | 'choice';
  options: Chip<T>[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
};

/**
 * A row of options, one of them selected. A `choice` is drawn as pills that wrap on narrow screens;
 * `tabs` as a tab bar with the selected one underlined.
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
  return (
    <View
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      accessibilityLabel={label}
      style={tabs ? styles.tabs : styles.group}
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
            disabled={disabled}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            {...spaceSelects(() => {
              if (!selected && !disabled) onChange(option.value);
            })}
            style={[
              tabs ? styles.tab : styles.chip,
              selected && (tabs ? styles.tabSelected : styles.selected),
              disabled && styles.disabled,
            ]}
          >
            {option.icon ? (
              <Icon
                name={option.icon}
                size={16}
                color={selected && !tabs ? colors.onPrimary : colors.primary}
              />
            ) : null}
            <Text
              variant="label"
              color={tabs ? (selected ? 'primary' : 'muted') : selected ? 'onPrimary' : 'primary'}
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
  disabled: { opacity: 0.5, cursor: 'auto' },
});
