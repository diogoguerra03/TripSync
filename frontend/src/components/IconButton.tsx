import {
  useImperativeHandle,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type Ref,
} from 'react';
import { ActivityIndicator, Pressable, StyleSheet, type View } from 'react-native';

import { Icon } from '@/components/Icon';
import { useWebBusy } from '@/components/useWebBusy';
import { colors, MIN_TOUCH, radii } from '@/theme';

type IconButtonProps = {
  icon: ComponentProps<typeof Icon>['name'];
  /** The spoken name: an icon alone says nothing. */
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** A spinner instead of the icon; presses are ignored and it is announced as busy. */
  loading?: boolean;
  /** Busy without a spinner of its own (one is shown nearby). */
  busy?: boolean;
  /** For a button that opens a menu: whether it is open. */
  expanded?: boolean;
  ref?: Ref<ComponentRef<typeof View>>;
};

/** A round button with only an icon, at the minimum touch size. */
export function IconButton({
  icon,
  label,
  onPress,
  disabled = false,
  loading = false,
  busy = false,
  expanded,
  ref,
}: IconButtonProps) {
  // While busy the button is NOT disabled: on the web that would throw the keyboard focus (which
  // is often on this very button) back to the top of the page. It only ignores presses.
  const waiting = loading || busy;
  const off = disabled || waiting;
  const node = useRef<ComponentRef<typeof View>>(null);
  useImperativeHandle(ref, () => node.current as ComponentRef<typeof View>, []);
  useWebBusy(node, waiting, disabled);
  return (
    <Pressable
      ref={node}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy: waiting, expanded }}
      aria-busy={waiting}
      aria-expanded={expanded}
      aria-haspopup={expanded === undefined ? undefined : 'menu'}
      disabled={disabled || undefined}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [
        styles.button,
        (pressed || expanded) && !off && styles.active,
        (disabled || busy) && styles.disabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={colors.primary} aria-hidden />
      ) : (
        <Icon name={icon} size={20} color={colors.primary} />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  active: { backgroundColor: colors.primarySoft },
  disabled: { opacity: 0.4, cursor: 'auto' },
});
