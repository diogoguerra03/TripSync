import { useRef, useState } from 'react';
import { StyleSheet, type TextInputInstance } from 'react-native';

import { useFocusWhenEditable } from '@/components/useFocusWhenEditable';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { spacing, useLayout } from '@/theme';

import {
  describeUsernameError,
  EMPTY_USERNAME_MESSAGE,
  USERNAME_RULES_HINT,
} from './usernameMessages';
import { useSetUsername } from './useSetUsername';

/**
 * Account completion, shown by `AccountSetupGate` while no username exists. No navigator is mounted
 * then (see RootNavigator): there is nothing to navigate to, back out of or deep-link past.
 * The only ways out are claiming a username or logging out. The server validates (trims, lowercases,
 * rules, reserved and taken names); the one local check is that something was entered.
 */
export function UsernameSetupScreen() {
  const { signOut } = useAuth();
  const { save, isPending } = useSetUsername();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const input = useRef<TextInputInstance>(null);
  const focusField = useFocusWhenEditable(!isPending);
  const { isWide } = useLayout();

  async function submit() {
    if (isPending || signingOut) return;
    const username = value.trim();
    if (username === '') {
      setError(EMPTY_USERNAME_MESSAGE);
      input.current?.focus();
      return;
    }
    setError(null);
    try {
      await save(username);
      // Success replaces the current-user entry, which removes this screen: nothing else to do.
    } catch (e) {
      setError(describeUsernameError(e));
      focusField(input.current);
    }
  }

  async function logout() {
    setSigningOut(true);
    await signOut();
    setSigningOut(false);
  }

  return (
    <Screen
      width="compact"
      title="Choose your username"
      subtitle="Your username is how people find you in TripSync."
    >
      <Card padding={isWide ? 'spacious' : 'default'} style={styles.form}>
        <TextField
          ref={input}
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
      <Button label="Log out" variant="ghost" onPress={() => void logout()} loading={signingOut} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.lg },
});
