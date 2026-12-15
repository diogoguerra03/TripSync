import { Platform, Pressable, StyleSheet, type KeyDownEvent } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, DISABLED_OPACITY, MIN_TOUCH, radii, spacing } from '@/theme';

type ToggleChipProps = {
  label: string;
  /** Spoken name when the label alone is not enough (a day: its date). */
  accessibilityLabel?: string;
  selected: boolean;
  onToggle: () => void;
  /** Cannot be changed now (the limit is reached, or a request is running). */
  disabled?: boolean;
  /** Why it cannot be changed, said to assistive technology while it is disabled. */
  disabledReason?: string;
  /** The id of a visible line that says why (web: `aria-describedby`), used while it is disabled. */
  reasonId?: string;
};

/**
 * One of several choices that can be on or off, drawn as a pill. A selected one is filled and
 * carries a tick, so that the state does not rest on colour alone. It is a checkbox for assistive
 * technology, and Space toggles it on the web.
 */
export function ToggleChip({
  label,
  accessibilityLabel,
  selected,
  onToggle,
  disabled = false,
  disabledReason,
  reasonId,
}: ToggleChipProps) {
  const reason = disabled ? disabledReason : undefined;
  return (
    <Pressable
      accessibilityRole="checkbox"
      role="checkbox"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ checked: selected, disabled }}
      aria-checked={selected}
      accessibilityHint={reason}
      aria-describedby={disabled ? reasonId : undefined}
      disabled={disabled || undefined}
      onPress={disabled ? undefined : onToggle}
      {...(Platform.OS === 'web'
        ? {
            // react-native-web presses only button-like elements with Space.
            onKeyDown: (event: KeyDownEvent) => {
              if (event.nativeEvent?.key !== ' ') return;
              event.preventDefault?.();
              if (!disabled) onToggle();
            },
          }
        : {})}
      style={[styles.chip, selected && styles.selected, disabled && styles.disabled]}
    >
      {selected ? <Icon name="checkmark" size={16} color={colors.onPrimary} /> : null}
      <Text
        variant="label"
        style={[styles.text, { color: selected ? colors.onPrimary : colors.text }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: MIN_TOUCH,
    // A long label wraps inside its pill instead of widening the dialog.
    maxWidth: '100%',
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    // Quiet when off (a neutral outline, 3:1 on white); the fill and the tick say what is on.
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    cursor: 'pointer',
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  text: { flexShrink: 1, minWidth: 0 },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
});
