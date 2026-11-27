import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, StyleSheet, View, type TextInputInstance } from 'react-native';

import { useFocusWhenEditable } from '@/components/useFocusWhenEditable';
import type { Me } from '@/api/me';
import { Button } from '@/components/Button';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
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

  const input = useRef<TextInputInstance>(null);
  const focusField = useFocusWhenEditable(!isPending);
  const change = useRef<ComponentRef<typeof View>>(null);
  // The form is going: on the web its focus returns to the button that opened it.
  const restore = useRef(false);
  useEffect(() => {
    if (editing || !restore.current) return;
    restore.current = false;
    if (Platform.OS === 'web') change.current?.focus();
  }, [editing]);

  const username = me.username;
  const lockedAt = lockedUntil(me.usernameChangeableAt, now ?? new Date());
  const lockedDate = lockedAt ? formatLongInstant(lockedAt) : null;
  const lockedText = lockedAt ? usernameLockedMessage(lockedDate ?? 'a later date') : null;

  // Same name (the server would answer 200 and change nothing): nothing to save.
  const unchanged = value.trim().toLowerCase() === username;

  function open() {
    if (lockedAt !== null) return;
    setValue('');
    setError(null);
    setEditing(true);
  }

  function close() {
    if (isPending) return;
    restore.current = true;
    setEditing(false);
    setError(null);
  }

  async function submit() {
    if (isPending || unchanged || lockedAt !== null) return;
    const next = value.trim();
    if (next === '') {
      setError(EMPTY_USERNAME_MESSAGE);
      input.current?.focus();
      return;
    }
    setError(null);
    try {
      await save(next);
      if (!mounted.current) return;
      restore.current = true;
      setEditing(false);
      toast.success('Username updated', { id: 'username-updated' });
    } catch (e) {
      if (!mounted.current) return;
      setError(describeUsernameError(e));
      focusField(input.current);
    }
  }

  const heading = (
    <Text variant="label" color="muted" accessibilityRole="header" aria-level={3}>
      Username
    </Text>
  );

  if (username === null) {
    // The setup gate normally makes this impossible; nothing is invented and nothing can be changed here.
    return (
      <View style={styles.row}>
        {heading}
        <Text>Not set</Text>
      </View>
    );
  }

  return (
    <View style={styles.row}>
      {/* The action sits beside the name, or below it (still at the end) when both do not fit. */}
      <View style={styles.summary}>
        <View style={styles.current}>
          {heading}
          <Text selectable accessibilityLabel={`Username: ${username}`}>{`@${username}`}</Text>
        </View>
        {editing ? null : (
          <View style={styles.change}>
            <Button
              ref={change}
              label="Change"
              accessibilityLabel="Change username"
              variant="ghost"
              onPress={open}
              // Focusable while locked: the focus comes back here after a refused rename.
              inactive={lockedAt !== null}
              accessibilityHint={lockedText ?? undefined}
            />
          </View>
        )}
      </View>
      {lockedText ? (
        <Text variant="caption" color="muted">
          {lockedText}
        </Text>
      ) : null}
      {editing ? (
        <View style={styles.form}>
          <TextField
            ref={input}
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
          <FormActions
            // Stacked: the card is too narrow for both labels side by side on a phone.
            stacked
            primary={
              <Button
                label="Save username"
                // Secondary: the page already has its primary action, "Save changes".
                variant="secondary"
                onPress={() => void submit()}
                loading={isPending}
                disabled={unchanged || lockedAt !== null}
              />
            }
            cancel={
              <Button
                label="Cancel"
                variant="ghost"
                onPress={close}
                disabled={isPending}
                accessibilityLabel="Cancel changing username"
              />
            }
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: spacing.xs },
  summary: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.md },
  current: { flexGrow: 1, flexShrink: 1, gap: spacing.xs },
  change: { marginLeft: 'auto' },
  form: { gap: spacing.md, marginTop: spacing.xs },
});
