import { Link, type Href } from 'expo-router';
import {
  useId,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
  type ComponentRef,
} from 'react';
import { Animated, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { usePressFeedback } from '@/components/usePressFeedback';
import {
  colors,
  DISABLED_OPACITY,
  FLOATING_NAV_GAP,
  FLOATING_NAV_HEIGHT,
  shadows,
  spacing,
} from '@/theme';

import { useGlide } from './useGlide';

type IconName = ComponentProps<typeof Icon>['name'];

export type FloatingNavItem = {
  key: string;
  label: string;
  icon: IconName;
  /** A destination with an address (a real link on the web)... */
  href?: Href;
  /** ...or an action on this page (a trip's section, the More sheet). */
  onPress?: () => void;
  /** Drawn as the selected one: the indicator sits under it. */
  selected: boolean;
  /** `aria-current="page"`: this item is where the user is. */
  current?: boolean;
  /** The spoken name, when the visible label alone does not say enough. */
  accessibilityLabel?: string;
  /** What it does, read after the name (on the web through `aria-describedby`). */
  accessibilityHint?: string;
  /** For an item that opens a dialog: whether it is open. */
  expanded?: boolean;
  ref?: Ref<ComponentRef<typeof View>>;
};

type FloatingNavProps = {
  /** Names the navigation landmark. */
  label: string;
  items: FloatingNavItem[];
  /** No item can be used (a dialog that must be finished first is open). */
  disabled?: boolean;
  /**
   * The bar is not shown for now (the on-screen keyboard is up). Pages still keep its room: the
   * baseline of `NavInsetProvider` does not depend on it.
   */
  hidden?: boolean;
  /**
   * Only the bar's room, with no bar: another one (a trip's own bar) is drawn there. What is
   * `above` stays where it is, and stays mounted (the offline notice keeps its state).
   */
  reserve?: boolean;
  /** Nothing of the column is shown (a dialog covers it), but it stays mounted. */
  concealed?: boolean;
  /** The widest the bar gets; it is narrower when the window is. */
  maxWidth: number;
  /** Shown above the bar, inside the same floating column (the offline notice). */
  above?: ReactNode;
  /** The whole floating column's height, gap and safe area included: the room pages keep free. */
  onHeight?: (height: number) => void;
  testID?: string;
};

/** Inner padding of the bar, between its border and the items. */
const PAD = 5;
const ITEM_HEIGHT = FLOATING_NAV_HEIGHT - 2 * PAD - 2;
/** Corner radius of an item and of the indicator. */
const ITEM_RADIUS = 18;

/**
 * The floating navigation bar of narrow screens: a rounded white bar at the bottom, centered, each
 * item an icon over a label that is always shown, and ONE soft teal indicator that slides to the
 * selected item (it never fades out of one item and into another).
 *
 * The items share the width equally, so the indicator only translates (`useGlide`; no width is
 * animated). It is drawn once the bar has been measured, already in place. Each item is at least
 * 44 px wide and is `ITEM_HEIGHT` (52 px) high. Items with an address are links (`<a href>` on the
 * web: history, deep links and new tabs work); the others are buttons.
 *
 * The bar takes no room in the page: it floats over it. Pages keep its height free at their bottom
 * (`useNavInset`), which `onHeight` feeds.
 */
export function FloatingNav({
  label,
  items,
  disabled = false,
  hidden = false,
  reserve = false,
  concealed = false,
  maxWidth,
  above,
  onHeight,
  testID,
}: FloatingNavProps) {
  const insets = useSafeAreaInsets();
  const [rowWidth, setRowWidth] = useState(0);
  const slot = rowWidth > 0 && items.length > 0 ? rowWidth / items.length : 0;
  const selectedIndex = items.findIndex((item) => item.selected);
  const x = useGlide(slot > 0 && selectedIndex >= 0 ? selectedIndex * slot : null, slot);

  return (
    <View
      pointerEvents="box-none"
      onLayout={(event) => onHeight?.(Math.ceil(event.nativeEvent.layout.height))}
      style={[
        styles.column,
        {
          paddingBottom: FLOATING_NAV_GAP + insets.bottom,
          paddingLeft: FLOATING_NAV_GAP + insets.left,
          paddingRight: FLOATING_NAV_GAP + insets.right,
        },
        concealed && styles.hidden,
      ]}
      testID={testID}
    >
      {reserve || hidden ? null : <Fade />}
      {above ? <View style={styles.above}>{above}</View> : null}
      {reserve ? (
        <View pointerEvents="none" style={styles.reserve} />
      ) : (
        <View
          role="navigation"
          aria-label={label}
          accessibilityLabel={label}
          pointerEvents={disabled ? 'none' : 'auto'}
          style={[styles.bar, { maxWidth }, shadows.md, hidden && styles.hidden]}
        >
          <View
            style={styles.row}
            onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}
            testID={testID ? `${testID}-indicator-row` : undefined}
          >
            {slot > 0 && selectedIndex >= 0 ? (
              <Animated.View
                aria-hidden
                testID={testID ? `${testID}-indicator` : undefined}
                pointerEvents="none"
                style={[styles.indicator, { width: slot, transform: [{ translateX: x }] }]}
              />
            ) : null}
            {items.map((item) => (
              <NavItem key={item.key} item={item} disabled={disabled} />
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

function NavItem({ item, disabled }: { item: FloatingNavItem; disabled: boolean }) {
  const press = usePressFeedback(!disabled);
  // react-native-web drops `accessibilityHint`: on the web the hint is a hidden description.
  const hintId = useId();
  const webHint = Platform.OS === 'web' && item.accessibilityHint ? item.accessibilityHint : null;
  const color = item.selected ? colors.onPrimarySoft : colors.muted;
  const content = (
    <Animated.View style={[styles.itemInner, press.style]}>
      <Icon name={item.icon} size={22} color={color} />
      <Text variant="caption" style={[styles.label, { color }]}>
        {item.label}
      </Text>
      {webHint ? (
        <Text id={hintId} style={styles.hidden}>
          {webHint}
        </Text>
      ) : null}
    </Animated.View>
  );
  const common = {
    ref: item.ref,
    accessibilityLabel: item.accessibilityLabel ?? item.label,
    accessibilityHint: item.accessibilityHint,
    'aria-describedby': webHint ? hintId : undefined,
    'aria-current': item.current ? ('page' as const) : undefined,
    style: StyleSheet.flatten([styles.item, disabled && styles.disabled]) as ViewStyle,
  };

  // Locked: nothing to follow or to press, and out of the tab order.
  if (disabled) {
    return (
      <Pressable
        {...common}
        disabled
        tabIndex={-1}
        accessibilityRole={item.href ? 'link' : 'button'}
        aria-disabled
        accessibilityState={{ disabled: true, selected: item.selected }}
      >
        {content}
      </Pressable>
    );
  }

  if (item.href) {
    return (
      <Link href={item.href} asChild>
        {/* Link's Slot needs a plain style object (no array/function) on its child. */}
        <Pressable
          {...common}
          accessibilityState={{ selected: item.selected }}
          onPressIn={press.onPressIn}
          onPressOut={press.onPressOut}
          android_ripple={{ color: colors.primarySoft, borderless: false }}
        >
          {content}
        </Pressable>
      </Link>
    );
  }

  return (
    <Pressable
      {...common}
      accessibilityRole="button"
      accessibilityState={{
        selected: item.selected,
        ...(item.expanded === undefined ? null : { expanded: item.expanded }),
      }}
      aria-haspopup={item.expanded === undefined ? undefined : 'dialog'}
      aria-expanded={item.expanded}
      onPress={item.onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      android_ripple={{ color: colors.primarySoft, borderless: false }}
    >
      {content}
    </Pressable>
  );
}

/** Steps of the fade, top to bottom: from the page's colour showing through to nearly opaque. */
const FADE_STEPS = [0.1, 0.25, 0.4, 0.55, 0.7, 0.8, 0.88];
/** The fade is this high in all (14 px): a soft edge, never a veil over the page. */
const FADE_STEP_HEIGHT = 2;
export const FLOATING_NAV_FADE_HEIGHT = FADE_STEPS.length * FADE_STEP_HEIGHT;

/**
 * A subtle transition of the page's own colour at the very bottom edge of the window, in the gap
 * (and safe area) under the bar: the page does not end in a hard line below it. It never reaches
 * above the bar's own top, so nothing scrolling behind the bar is veiled; its height is fixed
 * (not tied to the safe area), so a tall gesture area does not make it taller. Drawn only (no
 * touches, nothing to read); the page keeps the bar's height free at its bottom.
 */
function Fade() {
  return (
    <View pointerEvents="none" aria-hidden style={styles.fade} testID="floating-nav-fade">
      {FADE_STEPS.map((opacity) => (
        <View key={opacity} style={[styles.fadeStep, { opacity }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: FLOATING_NAV_FADE_HEIGHT,
  },
  fadeStep: { height: FADE_STEP_HEIGHT, backgroundColor: colors.background },
  column: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    gap: spacing.sm,
  },
  above: { alignSelf: 'stretch', alignItems: 'center' },
  bar: {
    width: '100%',
    height: FLOATING_NAV_HEIGHT,
    padding: PAD,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: ITEM_RADIUS + PAD + 1,
  },
  hidden: { display: 'none' },
  reserve: { height: FLOATING_NAV_HEIGHT },
  row: { flex: 1, flexDirection: 'row' },
  indicator: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: ITEM_RADIUS,
    backgroundColor: colors.primarySoft,
  },
  item: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 44,
    height: ITEM_HEIGHT,
    borderRadius: ITEM_RADIUS,
    cursor: 'pointer',
  },
  itemInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 2,
  },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '600', textAlign: 'center' },
  disabled: { opacity: DISABLED_OPACITY, cursor: 'auto' },
});
