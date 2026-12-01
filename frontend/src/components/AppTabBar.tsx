import { Link, type Href } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, StyleSheet, View } from 'react-native';

import { ApiStatus } from '@/components/ApiStatus';
import { useTabBarCovered, useTabBarLocked } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { SkipLink } from '@/components/web/SkipLink';
import {
  colors,
  DISABLED_OPACITY,
  MIN_TOUCH,
  radii,
  SIDEBAR_WIDTH,
  spacing,
  useLayout,
} from '@/theme';

/**
 * Route name -> URL. Tab routes are top-level files of the `(tabs)` group, so `index` is the group
 * root (`/`) and `profile` is `/profile`; a trailing `/index` is dropped.
 * Limitation: nested or dynamic routes are not handled here (the trip pages are hidden tabs, which
 * never get an item); a visible tab that points at one needs an explicit mapping.
 */
function tabHref(routeName: string): Href {
  return `/${routeName.replace(/(^|\/)index$/, '')}` as Href;
}

/**
 * Bottom tab bar on narrow screens, left sidebar (brand + nav + API status) on wide ones.
 * Used as the `tabBar` of the (tabs) navigator. Each tab is a `Link`, so on web it is a real
 * `<a href>`: browser history, deep links and "open in new tab" work. Semantically this is a
 * navigation landmark containing links (not an ARIA tablist: there are no tab panels), with
 * `aria-current="page"` on the active one. Icons come from each screen's `tabBarIcon` option.
 */
export function AppTabBar({ state, descriptors, insets }: BottomTabBarProps) {
  const { isWide } = useLayout();
  // A dialog of the tabs (Edit trip) is open: the bar cannot be used until it is closed.
  const locked = useTabBarLocked();
  const covered = useTabBarCovered();

  // Routes of the group that are not tabs (a trip's page) get no item: they are declared with
  // `tabBarItemStyle: { display: 'none' }`, React Navigation's own way to say so. While one of them
  // is open, the first tab (My Trips, which they belong to) is shown as the active one.
  const isHidden = (key: string) =>
    StyleSheet.flatten(descriptors[key]?.options.tabBarItemStyle)?.display === 'none';
  const hiddenOpen = isHidden(state.routes[state.index].key);

  const items = state.routes.flatMap((route, index) => {
    const { options } = descriptors[route.key];
    if (isHidden(route.key)) return [];
    const focused = hiddenOpen ? index === 0 : state.index === index;
    const label = options.title ?? route.name;
    // The sidebar's current item sits on soft teal, where the brand teal reads too faintly.
    const color = focused ? (isWide ? colors.onPrimarySoft : colors.primary) : colors.muted;

    const itemStyle = [
      isWide ? styles.sideItem : styles.bottomItem,
      // Not by color alone: the sidebar fills the current item, the bottom bar draws a line on it.
      focused && (isWide ? styles.sideItemActive : styles.bottomItemActive),
    ];
    const content = (
      <>
        {options.tabBarIcon?.({ focused, color, size: isWide ? 22 : 24 })}
        <Text variant="label" style={{ color }}>
          {label}
        </Text>
      </>
    );

    // Locked: a disabled item without a link (no href to follow, nothing to focus or press).
    if (locked) {
      return [
        <Pressable
          key={route.key}
          disabled
          tabIndex={-1}
          accessibilityRole="link"
          accessibilityLabel={label}
          aria-current={focused ? 'page' : undefined}
          aria-disabled
          accessibilityState={{ selected: focused, disabled: true }}
          style={StyleSheet.flatten([...itemStyle, styles.locked])}
        >
          {content}
        </Pressable>,
      ];
    }

    return [
      <Link key={route.key} href={tabHref(route.name)} asChild>
        {/* Link's Slot needs a plain style object (no array/function) on its child. */}
        <Pressable
          accessibilityLabel={label}
          aria-current={focused ? 'page' : undefined}
          accessibilityState={{ selected: focused }}
          android_ripple={{ color: colors.primarySoft }}
          style={StyleSheet.flatten(itemStyle)}
        >
          {content}
        </Pressable>
      </Link>,
    ];
  });

  if (isWide) {
    return (
      <View
        style={[
          styles.sidebar,
          {
            width: SIDEBAR_WIDTH + insets.left,
            paddingTop: spacing.lg + insets.top,
            paddingBottom: spacing.lg + insets.bottom,
            paddingLeft: spacing.lg + insets.left,
          },
        ]}
      >
        <View style={styles.brand}>
          <View style={styles.logo}>
            <Text variant="heading" color="onPrimary">
              T
            </Text>
          </View>
          <Text variant="heading">TripSync</Text>
        </View>
        {locked ? null : <SkipLink />}
        <View
          role="navigation"
          aria-label="Main navigation"
          pointerEvents={locked ? 'none' : 'auto'}
          style={styles.sideList}
        >
          {items}
        </View>
        <View style={styles.sideFooter}>
          <ApiStatus />
        </View>
      </View>
    );
  }

  if (covered) return null;

  return (
    <View
      role="navigation"
      aria-label="Main navigation"
      pointerEvents={locked ? 'none' : 'auto'}
      style={[
        styles.bottomBar,
        { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right },
      ]}
    >
      {items}
    </View>
  );
}

const styles = StyleSheet.create({
  bottomBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  bottomItem: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    // Always there, so that selecting an item moves nothing.
    borderTopWidth: 3,
    borderTopColor: 'transparent',
    cursor: 'pointer',
  },
  bottomItemActive: { borderTopColor: colors.primary },
  sidebar: {
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border,
    paddingRight: spacing.lg,
    gap: spacing.xl,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
  },
  logo: {
    width: 36,
    height: 36,
    borderRadius: radii.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sideList: { flex: 1, gap: spacing.xs },
  sideItem: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  sideItemActive: { backgroundColor: colors.primarySoft },
  locked: { opacity: DISABLED_OPACITY, cursor: 'auto' },
  sideFooter: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md },
});
