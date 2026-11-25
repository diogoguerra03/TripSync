import { SplashScreen, Stack } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useCurrentUser } from '@/features/profile/useCurrentUser';
import { colors } from '@/theme';

import { useAuth } from './AuthProvider';

/**
 * Chooses which route groups exist for the current auth status and account state. Until the stored
 * session has been read nothing protected (and no login form) is rendered, so neither can flash on
 * screen. The route tree stays mounted across sign-in, sign-out and the username gate: only the guards
 * change, so there is no redirect code, and no history to go back through (only one group exists).
 */
export function RootNavigator() {
  const { status, retrySession } = useAuth();
  // The username gate. Fail closed: the app's routes exist ONLY once the current user (GET /me, the
  // shared query) has loaded and says, explicitly, that no username is required. While it loads, after
  // a failure, or while a username is required, the only route is `account-setup`. A refetch that
  // fails keeps the data already loaded, so a transient error never closes an open app.
  const currentUser = useCurrentUser();
  const appReady = status === 'signedIn' && currentUser.data?.usernameRequired === false;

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
        <EmptyState
          title="Can't reach TripSync"
          description="Check your connection. You are still signed in."
          action={<Button label="Try again" onPress={retrySession} />}
        />
      </View>
    );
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
      {/* Signed in but the account is not known to be complete (loading, failed, username missing):
          the ONLY route that exists, see AccountSetupGate. */}
      <Stack.Protected guard={status === 'signedIn' && !appReady}>
        <Stack.Screen name="account-setup" />
      </Stack.Protected>
      <Stack.Protected guard={status === 'signedOut'}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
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
