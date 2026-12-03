import { useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { ChipGroup } from '@/components/ChipGroup';
import { Text } from '@/components/Text';
import { focusNode } from '@/features/checklists/vanishingFocus';
import { colors, radii, spacing } from '@/theme';

import { DELETED_LINK } from './logic';

export type LinkOption = { id: string; title: string };

type Props = {
  /** "activity" or "expense": it names the field and its buttons. */
  noun: 'activity' | 'expense';
  /** The chosen id, '' for none, or `DELETED_LINK`. */
  value: string;
  /** What the booking said the link was called when it was read. */
  savedTitle: string | null;
  /** Undefined until read. */
  options: LinkOption[] | undefined;
  loading: boolean;
  failed: boolean;
  /** Asks for the options the first time the list is opened. */
  onOpen: () => void;
  onRetry: () => void;
  onChange: (id: string) => void;
  disabled: boolean;
  /** Said under the field when there is nothing to choose from. */
  emptyText: string;
  /** The server's refusal of this link, announced when it appears. */
  error?: string | null;
};

const NONE = '';

/**
 * Chooses the one activity or expense a booking points to, by title only. Nothing but the title of
 * a record is ever shown here: an expense's money stays in the expenses.
 */
export function LinkPicker({
  noun,
  value,
  savedTitle,
  options,
  loading,
  failed,
  onOpen,
  onRetry,
  onChange,
  disabled,
  emptyText,
  error,
}: Props) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<ComponentRef<typeof View>>(null);
  const Noun = noun === 'activity' ? 'Activity' : 'Expense';
  const deleted = value === DELETED_LINK;
  const titleOf = (id: string) =>
    options?.find((o) => o.id === id)?.title ??
    (id === value ? savedTitle : null) ??
    `Linked ${noun}`;

  const choices = [
    { value: NONE, label: `No ${noun}` },
    ...(options ?? []).map((o) => ({ value: o.id, label: o.title })),
  ];
  // What is linked stays on the list even when the list does not know it (yet), unless the server
  // just said it is gone.
  if (value !== NONE && !deleted && !error && !choices.some((c) => c.value === value)) {
    choices.push({ value, label: titleOf(value) });
  }

  return (
    <View style={styles.group}>
      <Text variant="label">{Noun}</Text>
      {error ? (
        <Text variant="caption" color="error" role="alert" accessibilityLiveRegion="assertive">
          {error}
        </Text>
      ) : null}
      {deleted ? (
        <View style={styles.deleted} role="note">
          <Text variant="caption" color="error">
            The linked expense was deleted. Remove the link to clear this notice.
          </Text>
          <Button
            label="Unlink expense"
            variant="secondary"
            disabled={disabled}
            onPress={() => onChange(NONE)}
          />
        </View>
      ) : (
        <>
          <Text variant="body">{value === NONE ? `No ${noun} linked` : titleOf(value)}</Text>
          <View style={styles.actions}>
            <Button
              ref={toggle}
              label={
                open ? `Hide ${noun} list` : value === NONE ? `Link an ${noun}` : `Change ${noun}`
              }
              accessibilityLabel={
                open
                  ? `Hide the ${noun} list`
                  : value === NONE
                    ? `Link an ${noun}`
                    : `Change the linked ${noun}`
              }
              variant="secondary"
              expanded={open}
              disabled={disabled}
              onPress={() => {
                if (!open) onOpen();
                setOpen((now) => !now);
              }}
            />
            {value !== NONE ? (
              <Button
                label={`Unlink ${noun}`}
                variant="ghost"
                disabled={disabled}
                onPress={() => onChange(NONE)}
              />
            ) : null}
          </View>
          {open ? (
            failed ? (
              <View style={styles.actions}>
                <Text variant="caption" color="error">
                  {`Could not load the ${noun}s.`}
                </Text>
                <Button
                  label="Try again"
                  accessibilityLabel={`Load the ${noun}s again`}
                  variant="secondary"
                  onPress={onRetry}
                />
              </View>
            ) : loading || !options ? (
              <Text variant="caption" color="muted">
                {`Loading ${noun}s...`}
              </Text>
            ) : options.length === 0 && value === NONE ? (
              <Text variant="caption" color="muted">
                {emptyText}
              </Text>
            ) : (
              <ChipGroup
                label={`Choose ${noun}`}
                kind="choice"
                options={choices}
                value={value}
                onChange={(next, by) => {
                  onChange(next);
                  // The arrows only move through the choices: the list stays until one is picked
                  // by press or Space, or it is hidden.
                  if (by === 'arrow') return;
                  // The chip is about to go: the focus goes to the button that shows the list.
                  focusNode(toggle.current);
                  setOpen(false);
                }}
                disabled={disabled}
              />
            )
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  deleted: {
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.errorBorder,
    backgroundColor: colors.errorSoft,
  },
});
