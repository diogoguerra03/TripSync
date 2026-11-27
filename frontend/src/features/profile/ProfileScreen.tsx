import { useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { ApiStatus } from '@/components/ApiStatus';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { Screen } from '@/components/Screen';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { normalizeDisplayName, validateDisplayName } from '@/features/auth/validation';
import { initialsOf } from '@/features/members/initials';
import { UsernameSection } from '@/features/username/UsernameSection';
import { colors, spacing, useLayout } from '@/theme';

import { LogoutRow } from './LogoutRow';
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
  // A save that failed or got no answer: it can be sent again even if the field now reads like the
  // saved copy, which may be out of date (the write may have reached the server).
  const [unsettled, setUnsettled] = useState(false);
  const nameInput = useRef<TextInputInstance>(null);
  const stored = state.status === 'ready' ? state.me.displayName : '';
  const name = draft ?? stored;
  // Compared as it would be sent: spaces alone change nothing.
  const canSave = unsettled || (draft !== null && normalizeDisplayName(draft) !== stored);

  // The wide layout already shows the API status in the sidebar. Wait until the layout is known so
  // a wide screen never mounts (and pings the API from) both.
  const showApiStatus = isReady && !isWide;

  async function submit() {
    if (state.status !== 'ready' || saving || !canSave) return;
    const problem = validateDisplayName(name);
    setFieldError(problem);
    if (problem) {
      nameInput.current?.focus();
      return;
    }

    const result = await save(normalizeDisplayName(name));
    if (result.ok) {
      setDraft(null); // show the normalised name the server stored
      setUnsettled(false);
      toast.success('Profile updated', { id: 'profile-updated' });
    } else {
      setUnsettled(true);
      setFieldError(result.message);
    }
  }

  async function logout() {
    setSigningOut(true);
    await signOut();
    // The auth guard leaves this screen; reset in case sign-out did not unmount it.
    setSigningOut(false);
  }

  const me = state.status === 'ready' ? state.me : null;

  return (
    <Screen title="Profile" width="form">
      {me ? (
        <View style={styles.identity}>
          <Avatar size={64} initials={initialsOf(me.displayName)} />
          <View style={styles.grow}>
            <Text variant="heading">{me.displayName}</Text>
            {me.username ? <Text color="muted">{`@${me.username}`}</Text> : null}
          </View>
        </View>
      ) : null}

      {state.status === 'loading' ? (
        <Card>
          <EmptyState loading title="Loading your profile" />
        </Card>
      ) : state.status === 'error' ? (
        <Card>
          <LoadError
            title="Could not load your profile"
            description={state.message}
            onRetry={reload}
          />
        </Card>
      ) : (
        <Card padding={isWide ? 'spacious' : 'default'} style={styles.form}>
          <SectionHeader title="Personal information" />
          <TextField
            ref={nameInput}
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
          {/* Full width on a phone; its own width, at the end, where there is room. */}
          <View style={isWide ? styles.saveWide : undefined}>
            <Button
              label="Save changes"
              onPress={() => void submit()}
              loading={saving}
              // Not disabled: right after saving, the focus is on this button.
              inactive={!canSave}
            />
          </View>
          <View style={styles.divider} />
          <UsernameSection key={state.me.id} me={state.me} now={now} />
        </Card>
      )}

      {/* There in every state: logging out must not depend on the profile having loaded. */}
      <Card>
        <View style={styles.accountTitle}>
          <SectionHeader title="Account" />
        </View>
        {me ? (
          <>
            <View style={styles.email}>
              <Icon name="mail-outline" size={20} color={colors.muted} />
              <Text selectable style={styles.grow} accessibilityLabel={`Email: ${me.email}`}>
                {me.email}
              </Text>
            </View>
            <View style={styles.rowDivider} />
          </>
        ) : null}
        <LogoutRow onPress={() => void logout()} busy={signingOut} />
      </Card>

      {showApiStatus ? <ApiStatus /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  // `minWidth: 0` lets a long name or address wrap instead of widening the page.
  grow: { flex: 1, minWidth: 0 },
  form: { gap: spacing.lg },
  saveWide: { alignSelf: 'flex-end' },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  accountTitle: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xs,
  },
  email: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  rowDivider: { marginHorizontal: spacing.lg, borderTopWidth: 1, borderTopColor: colors.border },
});
