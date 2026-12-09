import { Tabs } from 'expo-router/js-tabs';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppTabBar } from '@/components/AppTabBar';
import { Icon } from '@/components/Icon';
import { NavInsetProvider } from '@/components/navigation/navInset';
import { ScreenShield } from '@/components/navigation/SceneShield';
import { tabTransition } from '@/components/navigation/tabTransition';
import { TabBarLockProvider, useDialogProtected } from '@/components/tabBarLock';
import { colors, duration, useLayout, useMotion, useMotionReady } from '@/theme';

/** How long after a trip page lost focus its clean dialogs must be gone (see the listener). */
const POP_CHECK_MS = duration.navigation + 100;

export default function TabsLayout() {
  return (
    <TabBarLockProvider>
      <NavInsetProvider>
        {/* The page color behind the screens: a cross-fade between two screens never shows anything
            lighter or darker in its middle. */}
        <View style={styles.root}>
          <TabsNavigator />
        </View>
      </NavInsetProvider>
    </TabBarLockProvider>
  );
}

function TabsNavigator() {
  const { isWide } = useLayout();
  const { reduced } = useMotion();
  // No transition before the first frame (a deep link, a reload) or with reduced motion.
  const ready = useMotionReady();
  // An Edit dialog with unsaved input or a running save is never popped when its tab loses focus.
  const dialogProtected = useDialogProtected();
  const protectedRef = useRef(dialogProtected);
  useEffect(() => {
    protectedRef.current = dialogProtected;
  }, [dialogProtected]);
  const popTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(popTimer.current), []);

  return (
    <Tabs
      tabBar={(props) => <AppTabBar {...props} />}
      // A screen that is no longer the current one is out of reach (focus, pointer, assistive
      // technology) from the moment the navigation changes, while it still fades out.
      screenLayout={({ children }) => <ScreenShield>{children}</ScreenShield>}
      screenOptions={{
        headerShown: false,
        // Wide: the top bar, above the screens. Narrow: the floating bar, which draws itself over
        // the bottom of the screens (it takes no room of its own).
        tabBarPosition: isWide ? 'top' : 'bottom',
        ...tabTransition(ready && !reduced),
      }}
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
      {/* Trip pages live in this group so the top bar stays around them (wide screens) and so that
          entering and leaving a trip is a transition between tabs. They are not tabs: the bar
          skips this route (display: none, see AppTabBar) and shows My Trips as the active one; on
          phones the trip page draws its own bar instead. NOT `href: null` / `hidden`: Expo Router
          (SDK 58) redirects away from a hidden tab when it is focused. The Edit dialog locks the
          bar while it is open (see `useLockTabBar`), so the route is normally never left with the
          dialog open. If it is (history, a link), `popToTopOnBlur` closes a clean dialog so a
          later trip never opens on a stale one. A dialog with unsaved input or a running save is
          not popped (that would ask "Discard changes?" over another screen): it brings itself back
          to the front instead, see `useDiscardGuard`. */}
      <Tabs.Screen
        name="trips/[id]"
        options={{
          title: 'Trip',
          tabBarItemStyle: { display: 'none' },
          popToTopOnBlur: !dialogProtected,
        }}
        listeners={({ navigation, route }) => ({
          // The navigator pops a clean dialog when the transition away from the trip FINISHES. A
          // transition cut short by another navigation (rapid Back / Forward) never finishes, so
          // the same is checked once the transition time is over.
          blur: () => {
            clearTimeout(popTimer.current);
            popTimer.current = setTimeout(() => {
              if (protectedRef.current || navigation.isFocused()) return;
              // Only when the TABS moved to another screen: a blur because the whole group lost
              // focus (a modal of the root over it, such as an invitation) leaves the trip as it is.
              const tabs = navigation.getState();
              if (tabs.routes[tabs.index]?.key === route.key) return;
              const nested = tabs.routes.find((r: { key: string }) => r.key === route.key)?.state;
              if (!nested?.key || !nested.index) return;
              navigation.dispatch({ type: 'POP_TO_TOP', target: nested.key });
            }, POP_CHECK_MS);
          },
        })}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
});
