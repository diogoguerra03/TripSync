import { Link, type Href } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { ApiDiagnostic, ApiStatus } from '@/components/ApiStatus';
import { Avatar } from '@/components/Avatar';
import { BrandMark } from '@/components/BrandMark';
import { Icon } from '@/components/Icon';
import { FloatingNav, type FloatingNavItem } from '@/components/navigation/FloatingNav';
import { useReportNavInset } from '@/components/navigation/navInset';
import { useKeyboardVisible } from '@/components/navigation/useKeyboardVisible';
import { useTabBarCovered, useTabBarLocked } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { SkipLink } from '@/components/web/SkipLink';
import { initialsOf } from '@/features/members/initials';
import { useCurrentUser } from '@/features/profile/useCurrentUser';
import {
  colors,
  DISABLED_OPACITY,
  MIN_TOUCH,
  radii,
  spacing,
  TOP_BAR_HEIGHT,
  useLayout,
} from '@/theme';

type IconName = ComponentProps<typeof Icon>['name'];

/**
 * Route name -> URL. Tab routes are top-level files of the `(tabs)` group, so `index` is the group
 * root (`/`) and `profile` is `/profile`; a trailing `/index` is dropped.
 * Limitation: nested or dynamic routes are not handled here (the trip pages are hidden tabs, which
 * never get an item); a visible tab that points at one needs an explicit mapping.
 */
function tabHref(routeName: string): Href {
  return `/${routeName.replace(/(^|\/)index$/, '')}` as Href;
}

/** The icon of each destination on phones. */
const ICONS: Record<string, IconName> = { index: 'airplane-outline', profile: 'person-outline' };
/** Each item of the main floating bar is this wide at most: the bar stays compact. */
const MAIN_ITEM_WIDTH = 120;

type Destination = { key: string; name: string; label: string; focused: boolean };

/**
 * The app's main navigation, used as the `tabBar` of the (tabs) navigator: My Trips and Profile.
 *
 * - Wide screens (tablet, desktop): a compact top bar, 56 px high, with the TripSync mark, My Trips
 *   and, at the right, Profile with the user's initials and its label. The offline notice, when
 *   there is one, sits right under it.
 * - Narrow screens (phones): a floating bar at the bottom (`FloatingNav`) with both destinations,
 *   icon and label always shown, and a sliding indicator. Inside a trip it gives way to the trip's
 *   own bar (the trip page draws it), and it gives way to a dialog that asks for the room
 *   (`useCoverTabBar`) and to the on-screen keyboard.
 *
 * Each destination is a `Link` (a real `<a href>` on the web: history, deep links and new tabs
 * work), in a navigation landmark, with `aria-current="page"` on the current one. While a dialog
 * of the tabs holds the bar locked, nothing can be followed (`useLockTabBar`).
 */
export function AppTabBar({ state, descriptors, insets }: BottomTabBarProps) {
  const { isWide, isReady } = useLayout();
  const locked = useTabBarLocked();
  const covered = useTabBarCovered();
  const typing = useKeyboardVisible();
  const [height, setHeight] = useState(0);

  // Routes of the group that are not tabs (a trip's page) get no item: they are declared with
  // `tabBarItemStyle: { display: 'none' }`, React Navigation's own way to say so. While one of them
  // is open, the first tab (My Trips, which they belong to) is shown as the active one.
  const isHidden = (key: string) =>
    StyleSheet.flatten(descriptors[key]?.options.tabBarItemStyle)?.display === 'none';
  const hiddenOpen = isHidden(state.routes[state.index].key);
  const destinations: Destination[] = state.routes.flatMap((route, index) =>
    isHidden(route.key)
      ? []
      : [
          {
            key: route.key,
            name: route.name,
            label: descriptors[route.key].options.title ?? route.name,
            focused: hiddenOpen ? index === 0 : state.index === index,
          },
        ],
  );

  // Phones: one floating column in every state, so that the offline notice above the bar is never
  // remounted (it would lose what it knows, ask the server again and be announced again). Inside a
  // trip the trip draws its own bar in the same place: the column keeps only the bar's room under
  // the notice. Under a dialog that covers the bar, nothing of it is shown.
  const inTrip = hiddenOpen;
  useReportNavInset('main', height, !isWide && !covered);

  if (isWide) {
    return (
      <TopBar destinations={destinations} locked={locked} showStatus={isReady} insets={insets} />
    );
  }

  const items: FloatingNavItem[] = destinations.map((destination) => ({
    key: destination.key,
    label: destination.label,
    icon: ICONS[destination.name] ?? 'ellipse-outline',
    href: tabHref(destination.name),
    selected: destination.focused,
    current: destination.focused,
  }));

  return (
    <FloatingNav
      label="Main navigation"
      items={items}
      disabled={locked}
      hidden={typing}
      reserve={inTrip}
      concealed={covered}
      maxWidth={items.length * MAIN_ITEM_WIDTH + 12}
      // Only there when the API cannot be reached (or just came back); nothing otherwise.
      above={isReady ? <ApiStatus variant="floating" /> : null}
      onHeight={setHeight}
      testID="main-floating-nav"
    />
  );
}

function TopBar({
  destinations,
  locked,
  showStatus,
  insets,
}: {
  destinations: Destination[];
  locked: boolean;
  showStatus: boolean;
  insets: BottomTabBarProps['insets'];
}) {
  const [trips, ...others] = destinations;
  const profile = others.find((d) => d.name === 'profile');
  const rest = others.filter((d) => d !== profile);
  return (
    <View testID="top-bar">
      <View
        style={[
          styles.topBar,
          {
            height: TOP_BAR_HEIGHT + insets.top,
            paddingTop: insets.top,
            paddingLeft: spacing.xl + insets.left,
            paddingRight: spacing.xl + insets.right,
          },
        ]}
      >
        {locked ? null : <SkipLink />}
        <BrandMark />
        <View
          role="navigation"
          aria-label="Main navigation"
          accessibilityLabel="Main navigation"
          pointerEvents={locked ? 'none' : 'auto'}
          style={styles.topNav}
        >
          {[trips, ...rest].filter(Boolean).map((d) => (
            <TopItem key={d.key} destination={d} locked={locked}>
              <Text variant="label" color={d.focused ? 'onPrimarySoft' : 'muted'}>
                {d.label}
              </Text>
            </TopItem>
          ))}
          <View style={styles.spacer} />
          {showStatus ? <ApiDiagnostic /> : null}
          {profile ? (
            <TopItem destination={profile} locked={locked} avatar>
              <ProfileAvatar />
              <Text variant="label" color={profile.focused ? 'onPrimarySoft' : 'muted'}>
                {profile.label}
              </Text>
            </TopItem>
          ) : null}
        </View>
      </View>
      {/* Only there when the API cannot be reached (or just came back); nothing otherwise. */}
      {showStatus ? (
        <View
          style={{
            paddingLeft: spacing.xl + insets.left,
            paddingRight: spacing.xl + insets.right,
          }}
        >
          <ApiStatus />
        </View>
      ) : null}
    </View>
  );
}

function TopItem({
  destination,
  locked,
  avatar = false,
  children,
}: {
  destination: Destination;
  locked: boolean;
  avatar?: boolean;
  children: ReactNode;
}) {
  const style = StyleSheet.flatten([
    styles.topItem,
    avatar && styles.topItemAvatar,
    destination.focused && styles.topItemActive,
    locked && styles.locked,
  ]) as ViewStyle;
  const common = {
    accessibilityLabel: destination.label,
    'aria-current': destination.focused ? ('page' as const) : undefined,
    style,
  };
  // Locked: a disabled item without a link (no href to follow, nothing to focus or press).
  if (locked) {
    return (
      <Pressable
        {...common}
        disabled
        tabIndex={-1}
        accessibilityRole="link"
        aria-disabled
        accessibilityState={{ selected: destination.focused, disabled: true }}
      >
        {children}
      </Pressable>
    );
  }
  return (
    <Link href={tabHref(destination.name)} asChild>
      {/* Link's Slot needs a plain style object (no array/function) on its child. */}
      <Pressable {...common} accessibilityState={{ selected: destination.focused }}>
        {children}
      </Pressable>
    </Link>
  );
}

/** The signed-in user's initials, or a person while they are not known yet. Decorative. */
function ProfileAvatar() {
  const name = useCurrentUser().data?.displayName;
  if (!name) {
    return (
      <View aria-hidden style={styles.avatarFallback}>
        <Icon name="person-outline" size={16} color={colors.onPrimarySoft} />
      </View>
    );
  }
  return <Avatar size={30} initials={initialsOf(name)} />;
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xl,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  topNav: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  spacer: { flex: 1 },
  topItem: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 14,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  topItemAvatar: { paddingLeft: 7, paddingRight: spacing.md, borderRadius: radii.pill },
  topItemActive: { backgroundColor: colors.primarySoft },
  avatarFallback: {
    width: 30,
    height: 30,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locked: { opacity: DISABLED_OPACITY, cursor: 'auto' },
});
