import { Link, type Href } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { Pressable, StyleSheet, View } from 'react-native';

import { ApiStatus } from '@/components/ApiStatus';
import { Text } from '@/components/Text';
import { colors, MIN_TOUCH, radii, SIDEBAR_WIDTH, spacing, useLayout } from '@/theme';

/**
 * Route name -> URL. Tab routes are top-level files of the `(tabs)` group, so `index` is the group
 * root (`/`) and `profile` is `/profile`; a trailing `/index` is dropped.
 * Limitation: nested or dynamic routes (`trips/[id]`) are not handled here; a tab that points at
 * one needs an explicit mapping.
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

  const items = state.routes.map((route, index) => {
    const focused = state.index === index;
    const { options } = descriptors[route.key];
    const label = options.title ?? route.name;
    const color = focused ? colors.primary : colors.muted;

    return (
      <Link key={route.key} href={tabHref(route.name)} asChild>
        {/* Link's Slot needs a plain style object (no array/function) on its child. */}
        <Pressable
          accessibilityLabel={label}
          aria-current={focused ? 'page' : undefined}
          accessibilityState={{ selected: focused }}
          android_ripple={{ color: colors.primarySoft }}
          style={StyleSheet.flatten([
            isWide ? styles.sideItem : styles.bottomItem,
            isWide && focused && styles.sideItemActive,
          ])}
        >
          {options.tabBarIcon?.({ focused, color, size: isWide ? 22 : 24 })}
          <Text variant="label" style={{ color }}>
            {label}
          </Text>
        </Pressable>
      </Link>
    );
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
        <View role="navigation" aria-label="Main navigation" style={styles.sideList}>
          {items}
        </View>
        <View style={styles.sideFooter}>
          <ApiStatus />
        </View>
      </View>
    );
  }

  return (
    <View
      role="navigation"
      aria-label="Main navigation"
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
    cursor: 'pointer',
  },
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
  sideFooter: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md },
});
