import { Tabs } from 'expo-router/js-tabs';

import { AppTabBar } from '@/components/AppTabBar';
import { Icon } from '@/components/Icon';
import { TabBarLockProvider, useDialogProtected } from '@/components/tabBarLock';
import { useLayout } from '@/theme';

export default function TabsLayout() {
  return (
    <TabBarLockProvider>
      <TabsNavigator />
    </TabBarLockProvider>
  );
}

function TabsNavigator() {
  const { isWide } = useLayout();
  // An Edit dialog with unsaved input or a running save is never popped when its tab loses focus.
  const dialogProtected = useDialogProtected();

  return (
    <Tabs
      tabBar={(props) => <AppTabBar {...props} />}
      screenOptions={{ headerShown: false, tabBarPosition: isWide ? 'left' : 'bottom' }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'My Trips',
          tabBarIcon: ({ color, size }) => (
            <Icon name="airplane-outline" color={color} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, size }) => <Icon name="person-outline" color={color} size={size} />,
        }}
      />
      {/* Trip pages live in this group so the sidebar / tab bar stays around them. They are not
          tabs: the tab bar skips this route (display: none, see AppTabBar) and shows My Trips as
          the active one. NOT `href: null` / `hidden`: Expo Router (SDK 58) redirects away from a
          hidden tab when it is focused. The Edit dialog locks the tab bar while it is open (see
          `useLockTabBar`), so the route is normally never left with the dialog open. If it is
          (history, a link), `popToTopOnBlur` closes a clean dialog so a later trip never opens on
          a stale one. A dialog with unsaved input or a running save is not popped (that would ask
          "Discard changes?" over another screen): it brings itself back to the front instead, see
          `useDiscardGuard`. */}
      <Tabs.Screen
        name="trips/[id]"
        options={{
          title: 'Trip',
          tabBarItemStyle: { display: 'none' },
          popToTopOnBlur: !dialogProtected,
        }}
      />
    </Tabs>
  );
}
