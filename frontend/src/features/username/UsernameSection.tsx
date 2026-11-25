import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Me } from '@/api/me';
import { Button } from '@/components/Button';
import { useToast } from '@/components/feedback';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { formatLongInstant } from '@/features/trips/format';
import { spacing } from '@/theme';

import {
  describeUsernameError,
  EMPTY_USERNAME_MESSAGE,
  USERNAME_RULES_HINT,
  usernameLockedMessage,
} from './usernameMessages';
import { useSetUsername } from './useSetUsername';

/**
 * Whether a rename is not allowed yet, from the server's `usernameChangeableAt` only (null: never
 * renamed, so allowed; a past instant: the cooldown is over). The device clock is used for nothing but
 * this comparison and the server still decides, so a wrong clock can only show a wrong hint.
 */
export function lockedUntil(changeableAt: string | null, now: Date): string | null {
  if (changeableAt === null) return null;
  const at = Date.parse(changeableAt);
  return Number.isNaN(at) || at <= now.getTime() ? null : changeableAt;
}

type Props = {
  me: Me;
  /** The current time; tests pass a fixed one. */
  now?: Date;
};

/**
 * The username on the Profile: shown as "@name" (presentation only; the stored value has no "@"), with
 * "Change username" opening an inline form in place. The form sends the raw input; the server trims,
 * lowercases and validates, so nothing here duplicates its rules. While `usernameChangeableAt` is in the
 * future the action is disabled and says until when. A rename writes the server's answer into the one
 * current-user cache entry (see `useSetUsername`), so the name and the new date appear at once.
 */
export function UsernameSection({ me, now }: Props) {
  const toast = useToast();
  const { save, isPending } = useSetUsername();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  // An answer can arrive after the screen is gone (sign-out, other account): nothing is shown then.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const username = me.username;
  const lockedAt = lockedUntil(me.usernameChangeableAt, now ?? new Date());
  const lockedDate = lockedAt ? formatLongInstant(lockedAt) : null;
  const lockedText = lockedAt ? usernameLockedMessage(lockedDate ?? 'a later date') : null;

  // Same name (the server would answer 200 and change nothing): nothing to save.
  const unchanged = value.trim().toLowerCase() === username;

  function open() {
    setValue('');
    setError(null);
    setEditing(true);
  }

  function close() {
    if (isPending) return;
    setEditing(false);
    setError(null);
  }

  async function submit() {
    if (isPending || unchanged || lockedAt !== null) return;
    const next = value.trim();
    if (next === '') {
      setError(EMPTY_USERNAME_MESSAGE);
      return;
    }
    setError(null);
    try {
      await save(next);
      if (!mounted.current) return;
      setEditing(false);
      toast.success('Username updated', { id: 'username-updated' });
    } catch (e) {
      if (mounted.current) setError(describeUsernameError(e));
    }
  }

  if (username === null) {
    // The setup gate normally makes this impossible; nothing is invented and nothing can be changed here.
    return (
      <View style={styles.row}>
        <Text variant="label" color="muted">
          Username
        </Text>
        <Text>Not set</Text>
      </View>
    );
  }

  return (
    <View style={styles.row}>
      <Text variant="label" color="muted">
        Username
      </Text>
      <Text selectable accessibilityLabel={`Username: ${username}`}>{`@${username}`}</Text>
      {lockedText ? (
        <Text variant="caption" color="muted">
          {lockedText}
        </Text>
      ) : null}
      {editing ? (
        <View style={styles.form}>
          <TextField
            label="New username"
            value={value}
            onChangeText={(v) => {
              setValue(v);
              setError(null);
            }}
            error={error}
            hint={USERNAME_RULES_HINT}
            editable={!isPending}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username-new"
            textContentType="username"
            returnKeyType="done"
            onSubmitEditing={() => void submit()}
          />
          <View style={styles.actions}>
            <Button
              label="Save username"
              onPress={() => void submit()}
              loading={isPending}
              disabled={unchanged || lockedAt !== null}
            />
            <Button
              label="Cancel"
              variant="secondary"
              onPress={close}
              disabled={isPending}
              accessibilityLabel="Cancel changing username"
            />
          </View>
        </View>
      ) : (
        <>
          <Button
            label="Change username"
            variant="secondary"
            onPress={open}
            disabled={lockedAt !== null}
            accessibilityHint={lockedText ?? undefined}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs },
  form: { gap: spacing.md, marginTop: spacing.xs },
  actions: { gap: spacing.sm },
});
