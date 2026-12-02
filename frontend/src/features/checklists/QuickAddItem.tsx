import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { ITEM_TITLE_MAX } from '@/api/checklists';
import { IconButton } from '@/components/IconButton';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { normalizeLine } from '@/features/trips/validation';
import { spacing } from '@/theme';

import { titleProblem } from './logic';

/** What became of an item sent from here; `error` is what to say beside the field. */
export type AddResult = { kind: 'added' } | { kind: 'refused' | 'uncertain'; error: string };

type QuickAddProps = {
  listTitle: string;
  /** Why nothing can be added right now (a limit), or null. */
  limit: string | null;
  /** An item is on its way. */
  pending: boolean;
  disabled: boolean;
  /** Undefined: nothing to report (it was not sent, or the account changed). */
  onAdd: (title: string) => Promise<AddResult | undefined>;
};

/**
 * One line at the foot of a checklist: type, press Enter, type the next. What is typed stays until
 * the server has it. After an unclear answer it is not sent again without a second, explicit press.
 */
export function QuickAddItem({ listTitle, limit, pending, disabled, onAdd }: QuickAddProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [unclear, setUnclear] = useState(false);
  const input = useRef<TextInputInstance>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function submit() {
    if (pending || disabled || limit) return;
    if (!normalizeLine(text)) return;
    const problem = titleProblem(text, ITEM_TITLE_MAX);
    if (problem) {
      setError(problem);
      return;
    }
    const sent = text;
    setError(null);
    const result = await onAdd(normalizeLine(sent));
    if (!mounted.current || !result) return;
    if (result.kind === 'added') {
      // Only what was sent is cleared: the next item may already be half typed.
      setText((now) => (now === sent ? '' : now));
      setUnclear(false);
    } else {
      setError(result.error);
      setUnclear(result.kind === 'uncertain');
    }
  }

  if (limit) {
    return (
      <View style={styles.full}>
        {error ? (
          <Text variant="caption" color="error" role="alert">
            {error}
          </Text>
        ) : null}
        <Text variant="caption" color="muted">
          {limit}
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.row}>
      <View style={styles.field}>
        <TextField
          ref={input}
          hideLabel
          label={`Add an item to ${listTitle}`}
          placeholder="Add an item"
          value={text}
          onChangeText={(next) => {
            setText(next);
            setError(null);
            // Other words are another item, not a resend.
            setUnclear(false);
          }}
          error={error}
          editable={!disabled}
          returnKeyType="done"
          // The next item can be typed straight away.
          submitBehavior="submit"
          blurOnSubmit={false}
          onSubmitEditing={() => void submit()}
        />
      </View>
      <View style={styles.button}>
        <IconButton
          icon="add"
          iconSize={24}
          label={unclear ? `Add anyway to ${listTitle}` : `Add item to ${listTitle}`}
          loading={pending}
          disabled={disabled}
          inactive={!normalizeLine(text)}
          onPress={() => {
            void submit();
            input.current?.focus();
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  full: { gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  field: { flex: 1, minWidth: 0 },
  // Level with the input, whatever is written under it.
  button: { paddingTop: 2 },
});
