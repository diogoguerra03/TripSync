import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { colors, focusRing, MIN_TOUCH, radii, spacing } from '@/theme';

export type Candidate = { id: string; name: string; former: boolean };

type Props = {
  person: Candidate;
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  /** Their calculated share (equal split), when ticked. */
  preview: string | null;
  /** Their typed amount (exact split), when ticked. */
  amount: string | null;
  /** What an empty amount field shows. */
  amountPlaceholder?: string;
  onAmount: (text: string) => void;
  amountError: string | null;
};

/** One person who may share an expense: a checkbox, with their share or an amount to type. */
export function ParticipantRow({
  person,
  checked,
  disabled,
  onToggle,
  preview,
  amount,
  amountPlaceholder,
  onAmount,
  amountError,
}: Props) {
  const [focused, setFocused] = useState(false);
  const label = person.former ? `${person.name}, former member` : person.name;
  // The web presses a checkbox with Space; Pressable only does that for buttons.
  // Not part of Pressable's own props, so handed over untyped.
  const keys: object =
    Platform.OS === 'web'
      ? {
          onKeyDown: (event: { key: string; preventDefault: () => void }) => {
            if (event.key !== ' ') return;
            event.preventDefault();
            if (!disabled) onToggle();
          },
        }
      : {};
  return (
    <View style={amount !== null ? styles.withAmount : undefined}>
      <Pressable
        accessibilityRole="checkbox"
        role="checkbox"
        accessibilityLabel={preview ? `${label}, ${preview}` : label}
        accessibilityState={{ checked, disabled }}
        aria-checked={checked}
        disabled={disabled}
        onPress={onToggle}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...keys}
        style={[
          styles.check,
          amount !== null && styles.beside,
          focused && Platform.OS !== 'web' && styles.focused,
        ]}
      >
        <Icon
          name={checked ? 'checkbox' : 'square-outline'}
          size={22}
          color={disabled ? colors.muted : colors.primary}
        />
        <View style={styles.name}>
          <Text variant="label">{person.name}</Text>
          {person.former ? (
            <Text variant="caption" color="muted">
              Former member
            </Text>
          ) : null}
        </View>
        {preview ? <Text variant="label">{preview}</Text> : null}
      </Pressable>
      {amount !== null ? (
        <View style={styles.amount}>
          <TextField
            compact
            label={`Amount for ${person.name}`}
            placeholder={amountPlaceholder}
            value={amount}
            onChangeText={onAmount}
            keyboardType="decimal-pad"
            inputMode="decimal"
            editable={!disabled}
            error={amountError}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Name and amount share a line where both fit; otherwise the amount goes under the name, still
  // against the right edge.
  withAmount: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    columnGap: spacing.sm,
    // Nearer to the name above than to the next one, so that a stacked amount is clearly theirs.
    marginBottom: spacing.xs,
  },
  check: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  focused: focusRing,
  name: { flex: 1, minWidth: 0 },
  // The basis, not the name's length, decides when to wrap, so every row does the same.
  beside: { flexGrow: 1, flexShrink: 1, flexBasis: 160, minWidth: 0, minHeight: MIN_TOUCH + 4 },
  amount: { width: 144, marginLeft: 'auto' },
});
