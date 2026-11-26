import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { describeError } from '@/api/describeError';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useAuth } from '@/features/auth/AuthProvider';
import { useCurrentUser } from '@/features/profile/useCurrentUser';
import { colors, spacing } from '@/theme';

import { UsernameSetupScreen } from './UsernameSetupScreen';

/**
 * What a signed-in user sees until the account is known to be complete. `RootNavigator` renders it
 * in place of the navigator, so there is no route to navigate to or deep-link past, and the address
 * that was opened is still there afterwards. It shows what the current user query says:
 * - loading: a spinner;
 * - failed: why, with Try again and Log out (never the app, never an assumed user);
 * - loaded: the username setup. (A complete account replaces this with the navigator, which is what
 *   opens the app, so nothing here navigates.)
 * No automatic retry beyond the query's own network retries: a persistent failure waits for the user.
 */
export function AccountSetupGate() {
  const { signOut } = useAuth();
  const { data, error, isError, isFetching, refetch } = useCurrentUser();

  if (data) return <UsernameSetupScreen />;

  if (isError && !isFetching) {
    return (
      <View style={styles.center}>
        <EmptyState
          title="Could not load your account"
          description={describeError(error)}
          action={
            <View style={styles.actions}>
              <Button label="Try again" onPress={() => void refetch()} />
              <Button label="Log out" variant="secondary" onPress={() => void signOut()} />
            </View>
          }
        />
      </View>
    );
  }

  return (
    <View style={styles.center}>
      <View accessibilityLabel="Loading" accessibilityRole="progressbar">
        <ActivityIndicator color={colors.primary} />
      </View>
      {/* Also while loading: a request that never answers (paused offline) must not trap the user. */}
      <View style={styles.actions}>
        <Button label="Log out" variant="secondary" onPress={() => void signOut()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  actions: { gap: spacing.md, alignSelf: 'stretch', padding: spacing.xl },
});
