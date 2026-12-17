import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';

import { Text } from '@/components/Text';
import { colors, focusRing, MIN_TOUCH, radii, spacing } from '@/theme';

type TextFieldProps = Omit<TextInputProps, 'style' | 'placeholderTextColor'> & {
  label: string;
  /** Validation message. Shown under the input, announced as an alert, and read with the input. */
  error?: string | null;
  /** Helper text shown under the input while there is no error. */
  hint?: string;
  /** Adds a show/hide toggle. Implies secureTextEntry while hidden. */
  passwordToggle?: boolean;
  /** Small caption under the input, right-aligned (e.g. "1,950 / 2,000"). Not announced on change. */
  counter?: string;
  /** Draws the counter as an error (over the limit). */
  counterInvalid?: boolean;
  /**
   * For a short figure in a row that already says what it is: no visible label (`label` still names
   * the input) and the text against the right edge.
   */
  compact?: boolean;
  /** No visible label where the placeholder and the surroundings say it (`label` still names it). */
  hideLabel?: boolean;
  /** Decoration inside the input row before the text (e.g. a search icon). */
  left?: ReactNode;
  /** Element inside the input row after the text (e.g. a calendar button). */
  right?: ReactNode;
  ref?: Ref<TextInputInstance>;
};

/**
 * "Password" -> "password"; any other label keeps its words ("Confirm password" -> "confirm password"),
 * so two toggles on one form never carry the same name.
 */
function toggleSubject(label: string): string {
  return label.toLowerCase().includes('password') ? label.toLowerCase() : 'password';
}

/** Labelled text input with error + hint, 44dp touch target and visible focus ring. */
export function TextField({
  label,
  error,
  hint,
  passwordToggle = false,
  counter,
  counterInvalid = false,
  compact = false,
  hideLabel = false,
  left,
  right,
  multiline,
  secureTextEntry,
  editable = true,
  ref,
  onFocus,
  onBlur,
  ...props
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const innerRef = useRef<TextInputInstance | null>(null);
  const description = error ?? hint;
  const id = useId();
  const labelId = `${id}-label`;
  const messageId = `${id}-message`;
  // The web ignores `accessibilityHint`: there the message under the input is tied to it by id.
  // Native keeps the hint.
  const webAssociations =
    Platform.OS === 'web'
      ? {
          'aria-labelledby': compact || hideLabel ? undefined : labelId,
          'aria-describedby': description ? messageId : undefined,
        }
      : {};
  const hidden = passwordToggle ? !revealed : secureTextEntry;

  return (
    <View style={styles.field}>
      {compact || hideLabel ? null : (
        <Text variant="label" id={labelId} onPress={() => innerRef.current?.focus()}>
          {label}
        </Text>
      )}
      <View
        style={[
          styles.inputRow,
          focused && styles.focused,
          error ? styles.invalid : null,
          focused && error ? styles.invalidFocused : null,
          !editable && styles.disabled,
        ]}
      >
        {left ? <View style={styles.leading}>{left}</View> : null}
        <TextInput
          {...props}
          ref={(node) => {
            innerRef.current = node;
            if (typeof ref === 'function') ref(node);
            else if (ref) ref.current = node;
          }}
          accessibilityLabel={label}
          accessibilityHint={description}
          aria-invalid={error ? true : undefined}
          aria-label={label}
          {...webAssociations}
          secureTextEntry={hidden}
          multiline={multiline}
          editable={editable}
          placeholderTextColor={colors.muted}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[
            styles.input,
            left ? styles.afterLeading : null,
            multiline && styles.multiline,
            compact && styles.compact,
          ]}
        />
        {passwordToggle ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${revealed ? 'Hide' : 'Show'} ${toggleSubject(label)}`}
            onPress={() => setRevealed((v) => !v)}
            style={styles.toggle}
          >
            <Text variant="label" color={editable ? 'primary' : 'onPrimarySoft'}>
              {revealed ? 'Hide' : 'Show'}
            </Text>
          </Pressable>
        ) : null}
        {right}
      </View>
      {error ? (
        <Text
          variant="caption"
          color="error"
          id={messageId}
          role="alert"
          accessibilityLiveRegion="assertive"
        >
          {error}
        </Text>
      ) : hint ? (
        <Text variant="caption" color="muted" id={messageId}>
          {hint}
        </Text>
      ) : null}
      {counter ? (
        <Text variant="caption" color={counterInvalid ? 'error' : 'muted'} style={styles.counter}>
          {counter}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs },
  inputRow: {
    minHeight: MIN_TOUCH + 4,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
  },
  focused: { borderColor: colors.primary, borderWidth: 2 },
  invalid: { borderColor: colors.error },
  // The red border stays (it is still wrong); a ring says where the keyboard is.
  invalidFocused: focusRing,
  disabled: { backgroundColor: colors.surfaceMuted },
  input: {
    flex: 1,
    minHeight: MIN_TOUCH,
    paddingHorizontal: spacing.md,
    fontSize: 16, // 16+ stops iOS Safari from zooming into the field
    color: colors.text,
    // The row draws the focus ring, so drop the browser's own outline.
    outlineWidth: 0,
  },
  leading: { paddingLeft: spacing.md },
  // The input may be narrower than its placeholder: it must give way to what is beside it.
  afterLeading: { minWidth: 0, paddingLeft: spacing.sm },
  multiline: { minHeight: 112, paddingVertical: spacing.md, textAlignVertical: 'top' },
  compact: { minWidth: 0, textAlign: 'right' },
  counter: { textAlign: 'right' },
  toggle: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
});
