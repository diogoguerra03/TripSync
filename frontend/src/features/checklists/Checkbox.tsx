import { useImperativeHandle, useRef, type ComponentRef, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type KeyDownEvent,
} from 'react-native';

import { Icon } from '@/components/Icon';
import { useWebBusy } from '@/components/useWebBusy';
import { colors, DISABLED_OPACITY, MIN_TOUCH, radii, spacing } from '@/theme';

type CheckboxProps = {
  /** The spoken name. */
  label: string;
  checked: boolean;
  onToggle: () => void;
  /** A spinner in place of the box. It keeps the focus and ignores presses. */
  busy?: boolean;
  disabled?: boolean;
  /** What is written beside the box: part of the same target. */
  children?: ReactNode;
  ref?: Ref<ComponentRef<typeof View>>;
};

/** A box that is ticked or not, with its text, as one touch target. */
export function Checkbox({
  label,
  checked,
  onToggle,
  busy = false,
  disabled = false,
  children,
  ref,
}: CheckboxProps) {
  const node = useRef<ComponentRef<typeof View>>(null);
  useImperativeHandle(ref, () => node.current as ComponentRef<typeof View>, []);
  useWebBusy(node, busy, disabled);
  const off = busy || disabled;
  return (
    <Pressable
      ref={node}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: off, busy }}
      aria-checked={checked}
      aria-busy={busy}
      disabled={disabled || undefined}
      onPress={off ? undefined : () => onToggle()}
      {...(Platform.OS === 'web'
        ? {
            // react-native-web presses only button-like elements with Space.
            onKeyDown: (event: KeyDownEvent) => {
              if (event.nativeEvent?.key !== ' ') return;
              event.preventDefault?.();
              if (!off) onToggle();
            },
          }
        : {})}
      style={({ pressed }) => [styles.target, pressed && !off && styles.pressed, off && styles.off]}
    >
      <View style={styles.mark} aria-hidden>
        {busy ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <View style={[styles.box, checked && styles.checked]}>
            {checked ? <Icon name="checkmark" size={16} color={colors.onPrimary} /> : null}
          </View>
        )}
      </View>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: {
    flex: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  pressed: { backgroundColor: colors.primarySoft },
  off: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  mark: { width: 32, alignItems: 'center', justifyContent: 'center' },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: colors.primary, borderColor: colors.primary },
});
