import { SplashScreen, Stack, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { LoadError } from '@/components/LoadError';
import { useCurrentUser } from '@/features/profile/useCurrentUser';
import { AccountSetupGate } from '@/features/username/AccountSetupGate';
import { colors } from '@/theme';

import { useAuth } from './AuthProvider';
import { RESET_PATH, recoveryUnderWay } from './passwordRecovery';

/**
 * Chooses what exists for the current auth status and account state.
 *
 * The navigator is mounted only once it is known who is looking: the stored session has been read
 * and, when signed in, the account is complete. Until then a spinner, the offline notice or the
 * account gate is shown INSTEAD of it. That is what keeps the address across a browser refresh or a
 * link opened in a new tab: Expo Router has already read it, and it waits until the navigator
 * mounts. Mounting the navigator while the account is still unknown would make the guards redirect
 * away from the address (they redirect on every change), losing it.
 */
export function RootNavigator() {
  const { status, retrySession } = useAuth();
  // The username gate. Fail closed: the app exists ONLY once the current user (GET /me, the shared
  // query) has loaded and says, explicitly, that no username is required. While it loads, after a
  // failure, or while a username is required, `AccountSetupGate` is all there is: no route is
  // mounted at all. A refetch that fails keeps the data already loaded, so a transient error never
  // closes an open app.
  const currentUser = useCurrentUser();
  const appReady = status === 'signedIn' && currentUser.data?.usernameRequired === false;
  const pathname = usePathname();

  useEffect(() => {
    // Keeps the native splash screen up until the first status is known.
    if (status !== 'loading') SplashScreen.hideAsync().catch(() => {});
  }, [status]);

  if (status === 'loading') {
    // Web has no native splash: show a neutral spinner instead of any screen.
    return (
      <View style={styles.loading} accessibilityLabel="Loading" accessibilityRole="progressbar">
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (status === 'unavailable') {
    // A session is stored but the server cannot be reached to check it (offline start). Neither
    // the login form nor the signed-in screens fit; the session is kept and retried.
    return (
      <View style={styles.loading}>
        <LoadError
          title="Can't reach TripSync"
          description="Check your connection. You are still signed in."
          onRetry={retrySession}
        />
      </View>
    );
  }

  // Signed in, but the account is not known to be complete (loading, failed, username missing).
  // Except over an open password recovery, which is not the app's session: signing in from another
  // tab must not throw it (and what was typed) away. No signed-in screen is mounted by this.
  if (status === 'signedIn' && !appReady && !(pathname === RESET_PATH && recoveryUnderWay())) {
    return <AccountSetupGate />;
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={appReady}>
        <Stack.Screen name="(tabs)" />
        {/* A dialog over My Trips: the previous screen stays mounted and visible behind it. */}
        <Stack.Screen
          name="trips/new"
          options={{
            presentation: 'transparentModal',
            animation: 'fade',
            contentStyle: { backgroundColor: 'transparent' },
          }}
        />
        {/* Change password: a dialog over Profile. */}
        <Stack.Screen
          name="account/change-password"
          options={{
            presentation: 'transparentModal',
            animation: 'fade',
            contentStyle: { backgroundColor: 'transparent' },
          }}
        />
        {/* The invitation preview with Accept and Decline: the same kind of dialog over My Trips. A
            link opened while signed out goes to the sign-in screen (nothing remembers it). */}
        <Stack.Screen
          name="invitations/[id]"
          options={{
            presentation: 'transparentModal',
            animation: 'fade',
            contentStyle: { backgroundColor: 'transparent' },
          }}
        />
      </Stack.Protected>
      <Stack.Protected guard={status === 'signedOut'}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      {/* Where Google returns to. Reachable in both states (it signs in, then leaves), and last so
          that it is never the screen a closed guard falls back to. */}
      <Stack.Screen name="auth/callback" />
      {/* Where the password recovery email returns to. Both states too: signed in, it asks first. */}
      <Stack.Screen name="reset-password" />
    </Stack>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
});
