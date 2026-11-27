import { useContext, useEffect, useId, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import type { PlaceSuggestionDto } from '@/api/places';
import { Button } from '@/components/Button';
import { ToastInternalContext } from '@/components/feedback/toastContext';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { codePointLength } from '@/features/trips/validation';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import { placeArea, placeKind } from './labels';
import { PlaceAttribution } from './PlaceAttribution';
import { SEARCH_MAX, SEARCH_MIN, isSearchable, usePlaceSearch } from './usePlaceSearch';

type PlaceSearchFieldProps = {
  userId: string | null;
  tripId: string;
  active: boolean;
  editable: boolean;
  onSelect: (suggestion: PlaceSuggestionDto) => void;
  onTripLost: () => void;
};

const web = Platform.OS === 'web';
/** Web: a mouse press on a row must not first take the focus out of the input (see CountryField). */
const keepInputFocused = web
  ? ({ onMouseDown: (e: { preventDefault?: () => void }) => e.preventDefault?.() } as object)
  : undefined;

/**
 * Optional search above the location fields. Results are listed inline (a floating list would be
 * clipped by the dialog's scroller) and nothing is chosen without a press or Enter.
 *
 * Web: a combobox. Focus stays in the input; ArrowDown and ArrowUp move the active option, Enter
 * chooses it and never submits the form, Escape closes the results first and only then reaches the
 * dialog. Native: a list of buttons.
 */
export function PlaceSearchField({
  userId,
  tripId,
  active,
  editable,
  onSelect,
  onTripLost,
}: PlaceSearchFieldProps) {
  const [text, setText] = useState('');
  const [dismissed, setDismissed] = useState(false);
  const [highlighted, setHighlighted] = useState<{ query: string; index: number }>({
    query: '',
    index: -1,
  });
  const id = useId();
  const listId = `${id}-places`;
  const optionId = (index: number) => `${listId}-${index}`;
  const { query, result, failure, pausedBecause, retry } = usePlaceSearch({
    userId,
    tripId,
    text,
    active,
    onTripLost,
  });

  const items = result?.items ?? [];
  const open = query !== '' && !dismissed;
  const listOpen = open && items.length > 0;
  // The highlight belongs to the results it was moved on.
  const current = highlighted.query === query ? highlighted.index : -1;

  let status = '';
  let waiting = '';
  if (open) {
    if (codePointLength(query) < SEARCH_MIN) status = `Type at least ${SEARCH_MIN} characters.`;
    else if (!isSearchable(query)) status = "That text can't be searched.";
    else if (failure) status = failure.message;
    else if (result) {
      status =
        items.length === 0
          ? 'No places found. You can still type the location yourself.'
          : `${items.length} ${items.length === 1 ? 'place' : 'places'} found.`;
    } else if (pausedBecause) status = pausedBecause;
    else waiting = 'Searching…';
  }

  // Web: the dialog's own live region is a lasting one, which is what gets read.
  const say = useContext(ToastInternalContext)?.announce;
  useEffect(() => {
    if (web && status) say?.('polite', status);
  }, [say, status]);

  // Web: the dialog scrolls, so the option the arrows reach has to be brought into view.
  const activeId = web && listOpen && current >= 0 ? optionId(current) : null;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId]);

  /** Escape from the buttons and links around the results closes them too, not the dialog. */
  const escapeCloses = web
    ? ({
        onKeyDown: (e: { key: string; preventDefault: () => void }) => {
          if (e.key !== 'Escape' || !open) return;
          e.preventDefault();
          setDismissed(true);
        },
      } as object)
    : undefined;

  function change(next: string) {
    setText(next);
    setDismissed(false);
  }

  function choose(suggestion: PlaceSuggestionDto) {
    // Clearing the text also means no search follows from the choice.
    setText('');
    setHighlighted({ query: '', index: -1 });
    say?.('polite', `${suggestion.name} selected.`);
    onSelect(suggestion);
  }

  /** True when the key was used here and must not travel on (to the dialog, or to the form). */
  function handleKey(key: string): boolean {
    if (key === 'Enter') {
      if (listOpen && items[current]) choose(items[current]);
      return true;
    }
    if (key === 'Escape') {
      if (!open) return false;
      setDismissed(true);
      return true;
    }
    if ((key === 'ArrowDown' || key === 'ArrowUp') && items.length > 0) {
      if (!listOpen) {
        setDismissed(false);
        return true;
      }
      const step = key === 'ArrowDown' ? 1 : -1;
      const from = current < 0 && step < 0 ? 0 : current;
      setHighlighted({ query, index: (from + step + items.length) % items.length });
      return true;
    }
    return false;
  }

  const combobox = web
    ? ({
        role: 'combobox',
        'aria-expanded': listOpen,
        'aria-controls': listOpen ? listId : undefined,
        'aria-autocomplete': 'list',
        'aria-activedescendant': listOpen && current >= 0 ? optionId(current) : undefined,
      } as object)
    : {};

  return (
    <View style={styles.wrapper} {...escapeCloses}>
      <TextField
        label="Search for a place"
        hint="Search for a place or enter the location manually."
        placeholder="Search landmarks, restaurants, hotels..."
        left={<Icon name="search-outline" size={18} color={colors.muted} />}
        value={text}
        onChangeText={change}
        editable={editable}
        maxLength={SEARCH_MAX}
        autoComplete="off"
        autoCorrect={false}
        returnKeyType="search"
        submitBehavior="submit"
        blurOnSubmit={false} // react-native-web has no submitBehavior yet
        onKeyPress={(e) => {
          if (web && handleKey(e.nativeEvent.key)) {
            (e as { preventDefault?: () => void }).preventDefault?.();
          }
        }}
        {...combobox}
        right={
          text ? (
            <IconButton
              icon="close-circle-outline"
              tone="neutral"
              label="Clear search"
              disabled={!editable}
              onPress={() => change('')}
            />
          ) : undefined
        }
      />
      {waiting ? (
        <Text variant="caption" color="muted">
          {waiting}
        </Text>
      ) : null}
      {status ? (
        // Native reads this region; on the web the lasting one above speaks it.
        <Text
          variant="caption"
          color={failure || (pausedBecause && !result) ? 'error' : 'muted'}
          accessibilityLiveRegion={web ? 'none' : 'polite'}
        >
          {status}
        </Text>
      ) : null}
      {open && failure?.canRetry && !pausedBecause ? (
        <View style={styles.retry}>
          <Button label="Search again" variant="secondary" onPress={retry} disabled={!editable} />
        </View>
      ) : null}
      {listOpen ? (
        <>
          <View
            role={web ? ('listbox' as never) : 'list'}
            id={listId}
            aria-label="Place suggestions"
            style={styles.list}
            {...keepInputFocused}
          >
            {items.map((suggestion, index) => {
              const kind = placeKind(suggestion);
              const area = placeArea(suggestion);
              const detail = [kind.label, area].filter(Boolean).join(' · ');
              const name = [suggestion.name, suggestion.address, detail].filter(Boolean).join(', ');
              const option = web
                ? ({
                    role: 'option',
                    id: optionId(index),
                    'aria-selected': index === current,
                    // The input keeps the focus; options are reached with the arrows.
                    tabIndex: -1,
                  } as object)
                : { accessibilityRole: 'button' as const };
              return (
                <Pressable
                  // Two results can share an id, a name or an address.
                  key={`${index}:${suggestion.place.placeId}`}
                  accessibilityLabel={name}
                  aria-label={name}
                  {...option}
                  disabled={!editable}
                  onPress={() => choose(suggestion)}
                  style={({ pressed }) => [
                    styles.row,
                    index > 0 && styles.divider,
                    (pressed || index === current) && styles.rowActive,
                  ]}
                >
                  <View style={styles.icon}>
                    <Icon name={kind.icon} size={18} color={colors.primary} />
                  </View>
                  <View style={styles.text}>
                    <Text variant="label">{suggestion.name}</Text>
                    {suggestion.address ? (
                      <Text variant="caption" color="muted">
                        {suggestion.address}
                      </Text>
                    ) : null}
                    {detail ? (
                      <Text variant="caption" color="muted">
                        {detail}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
          <PlaceAttribution credits={result!.attribution} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.sm },
  retry: { alignSelf: 'flex-start' },
  list: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    cursor: 'pointer',
  },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  rowActive: { backgroundColor: colors.primarySoft },
  icon: { paddingTop: 2 },
  text: { flex: 1, minWidth: 0 },
});
