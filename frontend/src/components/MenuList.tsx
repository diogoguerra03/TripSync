import {
  Fragment,
  useEffect,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type RefObject,
} from 'react';
import { Platform, Pressable, StyleSheet, View, type KeyDownEvent, type Role } from 'react-native';

import { Icon } from '@/components/Icon';
import { AnchoredOverlay } from '@/components/menu/AnchoredOverlay';
import type { Align } from '@/components/menu/placeMenu';
import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, spacing } from '@/theme';

export type MenuOption = {
  key: string;
  label: string;
  /** Spoken name when the label alone is ambiguous. */
  accessibilityLabel?: string;
  icon?: ComponentProps<typeof Icon>['name'];
  /** Set (true or false) when the options are a choice of one: the current one is marked. */
  checked?: boolean;
  danger?: boolean;
  /** Choosing it opens a dialog or a screen: that waits until the menu is gone. */
  opensSurface?: boolean;
  /**
   * A small title shown above this option, starting a group of them (e.g. "Status"). Only seen:
   * each option's own name already says what it is about.
   */
  heading?: string;
  /** A line above this option, setting it apart from those before (e.g. Delete). */
  divider?: boolean;
  onSelect: () => void;
};

type MenuListProps = {
  /** Names the menu for assistive technology. */
  label: string;
  options: MenuOption[];
  /** The button that opened the menu: on the web it gets the focus back. */
  trigger: RefObject<unknown>;
  /** What the menu hangs from, when that is not the whole button (e.g. the pill inside it). */
  anchor?: RefObject<unknown>;
  /** Which edges of the menu and its anchor line up. */
  align?: Align;
  /** The option focused when it opens (web): the checked one (a choice) or the first (actions). */
  initialFocus?: 'checked' | 'first';
  onClose: () => void;
};

type DomNode = {
  focus?: (options?: { preventScroll: boolean }) => void;
  contains?: (other: unknown) => boolean;
  scrollIntoView?: (options: { block: 'nearest' }) => void;
};
type Dismiss = (after?: () => void) => void;
// The menu is not where its button is in the page: focusing must never scroll to it.
const focus = (node: unknown) => dom(node)?.focus?.({ preventScroll: true });
// A menu shortened to fit the window scrolls: only its own box has to move to show the option.
const reveal = (node: unknown) => dom(node)?.scrollIntoView?.({ block: 'nearest' });
const dom = (node: unknown) => node as DomNode | null | undefined;

/**
 * The options of a menu, floating next to the button that opened it (see `AnchoredOverlay`): it
 * takes no room in the page. On the web: focus moves in when it opens, arrows, Home and End
 * move, Enter and Space choose, Escape closes and returns to the button, and Tab or a press
 * elsewhere closes it. On native, choosing, pressing outside or Android Back closes it.
 */
export function MenuList({
  label,
  options,
  trigger,
  anchor = trigger,
  align = 'start',
  initialFocus = 'checked',
  onClose,
}: MenuListProps) {
  const isWeb = Platform.OS === 'web';
  const menu = useRef<ComponentRef<typeof View>>(null);
  const items = useRef<unknown[]>([]);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!isWeb) return;
    const current = initialFocus === 'first' ? 0 : options.findIndex((option) => option.checked);
    const first = items.current[Math.max(current, 0)];
    focus(first);
    // Once the menu has been placed (until then it is off screen).
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => reveal(first));
    if (typeof document === 'undefined') return;
    // On `click`, whose target is already decided: closing on pointerdown would move the page under
    // the pointer and the press would never reach what it was aimed at (and a scroll would close).
    const outside = (event: Event) => {
      const inside = [menu.current, trigger.current].some((node) =>
        dom(node)?.contains?.(event.target),
      );
      if (!inside) close.current();
    };
    document.addEventListener('click', outside, true);
    return () => document.removeEventListener('click', outside, true);
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const backToTrigger = () => {
    if (isWeb) focus(trigger.current);
  };

  function choose(option: MenuOption, dismiss: Dismiss) {
    // Focus goes back first, so a dialog the option opens returns it to the button when closed.
    backToTrigger();
    if (option.opensSurface) {
      dismiss(option.onSelect);
    } else {
      dismiss();
      option.onSelect();
    }
  }

  function onKey(event: KeyDownEvent, index: number, dismiss: Dismiss) {
    const key = event.nativeEvent?.key;
    if (key === 'Tab') {
      // Tab then moves on from the button, not from an option that is about to disappear.
      backToTrigger();
      dismiss();
      return;
    }
    const count = options.length;
    const next =
      key === 'ArrowDown'
        ? (index + 1) % count
        : key === 'ArrowUp'
          ? (index - 1 + count) % count
          : key === 'Home'
            ? 0
            : key === 'End'
              ? count - 1
              : null;
    if (key !== 'Escape' && key !== ' ' && next === null) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    if (key === 'Escape') {
      backToTrigger();
      dismiss();
    } else if (key === ' ') {
      choose(options[index], dismiss);
    } else if (next !== null) {
      focus(items.current[next]);
      reveal(items.current[next]);
    }
  }

  // The height of the items, the padding and the borders, until the menu says its own.
  const estimatedHeight =
    options.length * MIN_TOUCH +
    options.filter((option) => option.heading).length * 28 +
    spacing.xs * 2 +
    2;

  return (
    <AnchoredOverlay
      anchor={anchor}
      align={align}
      estimatedHeight={estimatedHeight}
      onClose={onClose}
      onGone={() => {
        // The focus is in the menu, which is about to go: back to its button, not to nowhere.
        backToTrigger();
        onClose();
      }}
    >
      {(dismiss) => (
        <View
          ref={menu}
          role="menu"
          aria-label={label}
          accessibilityLabel={label}
          style={styles.menu}
        >
          {options.map((option, index) => {
            const choice = option.checked !== undefined;
            return (
              <Fragment key={option.key}>
                {option.divider && !option.heading ? <View style={styles.divider} /> : null}
                {option.heading ? (
                  <View
                    aria-hidden
                    importantForAccessibility="no-hide-descendants"
                    style={styles.heading}
                  >
                    <Text variant="caption" color="muted">
                      {option.heading}
                    </Text>
                  </View>
                ) : null}
                <Pressable
                  ref={(node) => {
                    items.current[index] = node;
                  }}
                  // Native has no `menuitemradio`: there a choice is announced as a radio.
                  role={(choice ? (isWeb ? 'menuitemradio' : 'radio') : 'menuitem') as Role}
                  accessibilityLabel={option.accessibilityLabel ?? option.label}
                  accessibilityState={choice ? { checked: option.checked } : undefined}
                  aria-checked={option.checked}
                  onPress={() => choose(option, dismiss)}
                  {...(isWeb
                    ? { onKeyDown: (event: KeyDownEvent) => onKey(event, index, dismiss) }
                    : {})}
                  style={({ pressed }) => [
                    styles.item,
                    option.checked && styles.checked,
                    pressed && styles.pressed,
                  ]}
                >
                  {option.icon ? (
                    <Icon
                      name={option.icon}
                      size={18}
                      color={option.danger ? colors.error : colors.primary}
                    />
                  ) : null}
                  <Text
                    variant="label"
                    color={option.danger ? 'error' : 'text'}
                    style={styles.label}
                  >
                    {option.label}
                  </Text>
                  {option.checked ? (
                    <Icon name="checkmark" size={18} color={colors.primary} />
                  ) : null}
                </Pressable>
              </Fragment>
            );
          })}
        </View>
      )}
    </AnchoredOverlay>
  );
}

const styles = StyleSheet.create({
  menu: { paddingVertical: spacing.xs },
  divider: {
    marginVertical: spacing.xs,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
  },
  heading: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  checked: { backgroundColor: colors.surfaceMuted },
  item: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    cursor: 'pointer',
  },
  pressed: { backgroundColor: colors.primarySoft },
  label: { flex: 1 },
});
