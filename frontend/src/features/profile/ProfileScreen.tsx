import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ApiStatus } from '@/components/ApiStatus';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { normalizeDisplayName, validateDisplayName } from '@/features/auth/validation';
import { UsernameSection } from '@/features/username/UsernameSection';
import { spacing, useLayout } from '@/theme';

import { useProfile } from './useProfile';

export function ProfileScreen({ now }: { now?: Date } = {}) {
  const { isWide, isReady } = useLayout();
  const { signOut } = useAuth();
  const toast = useToast();
  const { state, saving, reload, save } = useProfile();
  const [signingOut, setSigningOut] = useState(false);

  // null = the user has not edited yet, so the field shows the name stored on the server.
  const [draft, setDraft] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const name = draft ?? (state.status === 'ready' ? state.me.displayName : '');

  // The wide layout already shows the API status in the sidebar. Wait until the layout is known so
  // a wide screen never mounts (and pings the API from) both.
  const showApiStatus = isReady && !isWide;

  async function submit() {
    if (state.status !== 'ready' || saving) return;
    const problem = validateDisplayName(name);
    setFieldError(problem);
    if (problem) return;

    const result = await save(normalizeDisplayName(name));
    if (result.ok) {
      setDraft(null); // show the normalised name the server stored
      toast.success('Profile updated', { id: 'profile-updated' });
    } else setFieldError(result.message);
  }

  async function logout() {
    setSigningOut(true);
    await signOut();
    // The auth guard leaves this screen; reset in case sign-out did not unmount it.
    setSigningOut(false);
  }

  return (
    <Screen title="Profile">
      {state.status === 'loading' ? (
        <Card>
          <EmptyState loading title="Loading your profile" />
        </Card>
      ) : state.status === 'error' ? (
        <Card>
          <EmptyState
            title="Could not load your profile"
            description={state.message}
            action={<Button label="Try again" onPress={reload} />}
          />
        </Card>
      ) : (
        <Card style={styles.form}>
          <View style={styles.readOnly}>
            <Text variant="label" color="muted">
              Email
            </Text>
            <Text selectable>{state.me.email}</Text>
          </View>
          <UsernameSection key={state.me.id} me={state.me} now={now} />
          <TextField
            label="Display name"
            value={name}
            onChangeText={(v) => {
              setDraft(v);
              setFieldError(null);
            }}
            error={fieldError}
            editable={!saving}
            autoCapitalize="words"
            autoComplete="name"
            textContentType="name"
            returnKeyType="done"
            onSubmitEditing={() => void submit()}
          />
          <Button label="Save changes" onPress={() => void submit()} loading={saving} />
        </Card>
      )}

      <Button
        label="Log out"
        variant="secondary"
        onPress={() => void logout()}
        loading={signingOut}
      />

      {showApiStatus ? (
        <View style={styles.connection}>
          <Text variant="label" color="muted">
            Connection
          </Text>
          <ApiStatus />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { padding: spacing.xl, gap: spacing.lg },
  readOnly: { gap: spacing.xs },
  connection: { gap: spacing.xs },
});
