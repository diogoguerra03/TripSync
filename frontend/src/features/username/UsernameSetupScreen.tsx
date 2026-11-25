import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { spacing } from '@/theme';

import {
  describeUsernameError,
  EMPTY_USERNAME_MESSAGE,
  USERNAME_RULES_HINT,
} from './usernameMessages';
import { useClaimUsername } from './useClaimUsername';

/**
 * Account completion, shown by `AccountSetupGate` on the `account-setup` route, which is the only
 * route a signed-in user has while no username exists (see RootNavigator): there is nothing to
 * navigate to, back out of or deep-link past.
 * The only ways out are claiming a username or logging out. The server validates (trims, lowercases,
 * rules, reserved and taken names); the one local check is that something was entered.
 */
export function UsernameSetupScreen() {
  const { signOut } = useAuth();
  const { claim, isPending } = useClaimUsername();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  async function submit() {
    if (isPending || signingOut) return;
    const username = value.trim();
    if (username === '') {
      setError(EMPTY_USERNAME_MESSAGE);
      return;
    }
    setError(null);
    try {
      await claim(username);
      // Success replaces the current-user entry, which removes this screen: nothing else to do.
    } catch (e) {
      setError(describeUsernameError(e));
    }
  }

  async function logout() {
    setSigningOut(true);
    await signOut();
    setSigningOut(false);
  }

  return (
    <Screen
      title="Choose your username"
      subtitle="Your username is how people find you in TripSync."
    >
      <Card style={styles.form}>
        <TextField
          label="Username"
          value={value}
          onChangeText={(v) => {
            setValue(v);
            setError(null);
          }}
          error={error}
          hint={USERNAME_RULES_HINT}
          editable={!isPending}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username-new"
          textContentType="username"
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
        <Button label="Continue" onPress={() => void submit()} loading={isPending} />
      </Card>
      <Button
        label="Log out"
        variant="secondary"
        onPress={() => void logout()}
        loading={signingOut}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { padding: spacing.xl, gap: spacing.lg },
});
