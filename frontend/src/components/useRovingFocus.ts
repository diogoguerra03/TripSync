import { useRef } from 'react';
import { Platform, type KeyDownEvent } from 'react-native';

type Options<T extends string> = {
  /** The items in the order they are drawn. */
  values: readonly T[];
  selected: T;
  /** `by` is 'arrow' when the choice came with moving: not a decision to be done with the group. */
  onSelect: (value: T, by?: 'arrow') => void;
  /**
   * `radio`: the arrows move and choose, as in a radio group. `tab`: they only move; Enter or
   * Space then shows that panel (showing one may read from the server).
   */
  kind: 'radio' | 'tab';
  disabled?: boolean;
};

type Focusable = { focus?: () => void } | null;
type Modifiers = { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean };

/** What one item takes; all absent on native. */
export type RovingProps = {
  ref?: (node: unknown) => void;
  tabIndex?: 0 | -1;
  onKeyDown?: (event: KeyDownEvent) => void;
};

/**
 * Web: the keyboard behavior of a tab list or a radio group. The group is one tab stop (the
 * selected item), the arrows, Home and End move inside it, and Space chooses (react-native-web
 * presses only button-like elements with Space). Spread the result on each item. Nothing on native.
 */
export function useRovingFocus<T extends string>({
  values,
  selected,
  onSelect,
  kind,
  disabled = false,
}: Options<T>) {
  const nodes = useRef(new Map<T, Focusable>());

  return (value: T): RovingProps => {
    if (Platform.OS !== 'web') return {};
    const stop = values.includes(selected) ? selected : values[0];
    return {
      ref: (node: unknown) => {
        nodes.current.set(value, node as Focusable);
      },
      // A disabled item keeps the -1 that Pressable gives it.
      ...(disabled ? {} : { tabIndex: value === stop ? (0 as const) : (-1 as const) }),
      onKeyDown: (event: KeyDownEvent) => {
        if (disabled) return;
        // A shortcut is the browser's (Alt+Left goes back), not a move within the group.
        const { altKey, ctrlKey, metaKey } = (event.nativeEvent ?? {}) as unknown as Modifiers;
        if (altKey || ctrlKey || metaKey) return;
        const key = event.nativeEvent?.key;
        if (key === ' ') {
          event.preventDefault?.();
          if (value !== selected) onSelect(value);
          return;
        }
        const at = values.indexOf(value);
        const count = values.length;
        const radio = kind === 'radio';
        const next =
          key === 'ArrowRight' || (radio && key === 'ArrowDown')
            ? (at + 1) % count
            : key === 'ArrowLeft' || (radio && key === 'ArrowUp')
              ? (at - 1 + count) % count
              : key === 'Home'
                ? 0
                : key === 'End'
                  ? count - 1
                  : null;
        if (next === null) return;
        event.preventDefault?.();
        const target = values[next];
        nodes.current.get(target)?.focus?.();
        if (radio && target !== selected) onSelect(target, 'arrow');
      },
    };
  };
}
