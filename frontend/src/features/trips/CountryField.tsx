import { useEffect, useRef, useState, type Ref } from 'react';
import { Platform, Pressable, StyleSheet, View, type TextInputInstance } from 'react-native';

import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import { countryName, searchCountries, type Country } from './countries';

/** What the field holds: the text shown, and the ISO code once a country has been chosen. */
export type CountryValue = { text: string; code: string | null };

type CountryFieldProps = {
  value: CountryValue;
  onChange: (next: CountryValue) => void;
  onBlur?: () => void;
  error?: string | null;
  editable?: boolean;
  /** Enter pressed while a country is already chosen (or nothing can be chosen): go on. */
  onAdvance?: () => void;
  ref?: Ref<TextInputInstance>;
};

const MAX_ROWS = 6;

/**
 * Web only: pressing the mouse on a row would first move focus away from the input, which closes
 * the list before the click can land on the row (the row disappears between mouse down and mouse
 * up). Cancelling the default of mouse down keeps the input focused. react-native-web passes
 * `onMouseDown` through to the DOM element; React Native's own types do not know it.
 */
const keepInputFocused =
  Platform.OS === 'web'
    ? ({ onMouseDown: (e: { preventDefault?: () => void }) => e.preventDefault?.() } as object)
    : undefined;
/** How long typing must pause before the number of matches is announced. */
const ANNOUNCE_DELAY_MS = 600;

/**
 * Country picker: a text input with a list of matching countries under it. Typing only filters the
 * list; a country is chosen only by an explicit act (tap or click on a row, or Enter on the
 * highlighted row, the first one unless the arrow keys moved it). Choosing stores the ISO code and
 * shows the name with its code. Any edit afterwards drops the code again, so what is shown as
 * chosen is always what will be sent. Text is never matched to a country by itself: "Guinea" lists
 * four countries and none is picked for the user.
 *
 * Accessibility: the input is labelled, every suggestion is a button named after the country, and
 * the number of matches is announced politely once typing pauses (not on every key). This is a
 * labelled input plus a list of buttons, not a full ARIA combobox (no aria-activedescendant); on
 * the web Tab reaches the rows, and ArrowDown/ArrowUp and Enter also work from the input.
 */
export function CountryField({
  value,
  onChange,
  onBlur,
  error,
  editable = true,
  onAdvance,
  ref,
}: CountryFieldProps) {
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(0);
  const [announced, setAnnounced] = useState({ query: '', text: '' });
  const pressing = useRef(false);

  const resolved = value.code !== null;
  const matches = !resolved && value.text.trim() ? searchCountries(value.text, MAX_ROWS) : [];
  const listVisible = focused && !dismissed && !resolved && value.text.trim() !== '';
  const statusText =
    matches.length === 0
      ? 'No countries found.'
      : `${matches.length} ${matches.length === 1 ? 'country' : 'countries'} found.`;

  // Announce the count once the user stops typing, not after every key.
  useEffect(() => {
    if (!listVisible) return;
    const query = value.text;
    const timer = setTimeout(() => setAnnounced({ query, text: statusText }), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [listVisible, statusText, value.text]);
  const announcement = announced.query === value.text ? announced.text : '';

  function choose(country: Country) {
    pressing.current = false;
    setDismissed(true);
    setActive(0);
    onChange({ text: country.name, code: country.code });
  }

  function handleChangeText(text: string) {
    setDismissed(false);
    setActive(0);
    onChange({ text, code: null });
  }

  function handleKey(key: string): boolean {
    if (!listVisible) return false;
    if (key === 'ArrowDown' && matches.length > 0) {
      setActive((i) => (i + 1) % matches.length);
      return true;
    }
    if (key === 'ArrowUp' && matches.length > 0) {
      setActive((i) => (i - 1 + matches.length) % matches.length);
      return true;
    }
    if (key === 'Escape') {
      setDismissed(true);
      return true;
    }
    return false;
  }

  return (
    <View style={styles.wrapper}>
      <TextField
        ref={ref}
        label="Destination country"
        value={value.text}
        onChangeText={handleChangeText}
        error={error}
        editable={editable}
        hint={resolved ? undefined : 'Start typing, then choose a country from the list.'}
        placeholder="e.g. Portugal"
        autoComplete="off"
        autoCorrect={false}
        autoCapitalize="words"
        returnKeyType="next"
        submitBehavior="submit"
        blurOnSubmit={false} // react-native-web has no submitBehavior yet
        onFocus={() => {
          setFocused(true);
          setDismissed(false);
        }}
        onBlur={() => {
          // A press on a suggestion blurs the input first; the list must survive until it lands.
          if (!pressing.current) setFocused(false);
          onBlur?.();
        }}
        onKeyPress={(e) => {
          if (handleKey(e.nativeEvent.key))
            (e as { preventDefault?: () => void }).preventDefault?.();
        }}
        onSubmitEditing={() => {
          if (listVisible && matches[active]) choose(matches[active]);
          else if (resolved) onAdvance?.();
        }}
      />
      {resolved && value.code ? (
        <Text variant="caption" color="ok" role="status">
          {`Selected: ${countryName(value.code)} (${value.code})`}
        </Text>
      ) : null}
      {listVisible ? (
        <View style={styles.list} {...keepInputFocused}>
          {matches.map((country, index) => (
            <Pressable
              key={country.code}
              accessibilityRole="button"
              accessibilityLabel={country.name}
              accessibilityState={{ selected: index === active }}
              onPressIn={() => {
                pressing.current = true;
              }}
              onPressOut={() => {
                pressing.current = false;
              }}
              onPress={() => choose(country)}
              style={({ pressed }) => [
                styles.row,
                (pressed || index === active) && styles.rowActive,
                index > 0 && styles.rowDivider,
              ]}
            >
              <Text style={styles.rowName} numberOfLines={1}>
                {country.name}
              </Text>
              <Text variant="caption" color="muted">
                {country.code}
              </Text>
            </Pressable>
          ))}
          {matches.length === 0 ? (
            <Text color="muted" style={styles.empty} aria-hidden>
              No countries found.
            </Text>
          ) : null}
          {/* Spoken count, updated after typing pauses; visually hidden. */}
          <Text role="status" accessibilityLiveRegion="polite" style={styles.spoken}>
            {announcement}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.xs },
  list: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    overflow: 'hidden',
  },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    cursor: 'pointer',
  },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowActive: { backgroundColor: colors.primarySoft },
  rowName: { flex: 1 },
  empty: { padding: spacing.md },
  spoken: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' },
});
