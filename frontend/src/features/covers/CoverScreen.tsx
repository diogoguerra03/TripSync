import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { TripCoverDto } from '@/api/coverData';
import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import type { TripDto } from '@/api/trips';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { Icon } from '@/components/Icon';
import { LoadError } from '@/components/LoadError';
import { ModalSheet } from '@/components/ModalSheet';
import { useLockTabBar } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useRovingFocus, type RovingProps } from '@/components/useRovingFocus';
import { useAuth } from '@/features/auth/AuthProvider';
import { countryName } from '@/features/trips/countries';
import { isTripOwner } from '@/features/trips/mapTrip';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { useTrip, type TripResult } from '@/features/trips/useTrip';
import { colors, radii, spacing, useLayout } from '@/theme';

import { CoverCredit, CoverImage, useCoverPhoto } from './CoverPhoto';
import { coverHref } from './hrefs';
import {
  COVER_REMOVED_MESSAGE,
  COVER_SAVED_MESSAGE,
  COVER_UNREADABLE_MESSAGE,
  describeCoverError,
  NOT_REMOVED_MESSAGE,
  NOT_SAVED_MESSAGE,
  PHOTO_GONE_MESSAGE,
  SAVE_UNCERTAIN_MESSAGE,
} from './messages';
import { useCoverPause } from './useCoverPause';
import {
  COVER_QUERY_MAX,
  isCoverQuery,
  normalizeCoverQuery,
  useCoverSearch,
} from './useCoverSearch';
import { useCoverWrites, type CoverIntent, type CoverOutcome } from './useCoverWrites';

const OWNER_ONLY_TITLE = 'Only the owner can change the cover';
const OWNER_ONLY_DESCRIPTION = 'Your role on this trip may have changed.';
/** Nothing typed here is lost by closing: only a request under way holds the dialog. */
const NO_DISCARD = { title: 'Discard changes?', description: '' };

const detailsHref = (id: string) => `/trips/${encodeURIComponent(id)}` as const;

/** Back to the trip, or to its page when the dialog was opened directly (reload, deep link). */
function backToDetails(id: string) {
  if (router.canGoBack()) router.back();
  else router.replace(detailsHref(id));
}

/** What the search field starts with: the destination, which is only searched when asked. */
export const defaultQuery = (trip: Pick<TripDto, 'destinationCity' | 'destinationCountry'>) =>
  normalizeCoverQuery(`${trip.destinationCity} ${countryName(trip.destinationCountry)}`)
    .slice(0, COVER_QUERY_MAX)
    .trim();

/** Columns of the photo grid for its measured width: two on a phone, three where there is room. */
export const photoColumns = (width: number) => (width >= 480 ? 3 : width >= 260 ? 2 : 1);

type Phase = 'idle' | 'saving' | 'removing' | 'checking' | 'unconfirmed';

function Photo({
  cover,
  selected,
  current,
  disabled,
  onSelect,
  roving,
}: {
  cover: TripCoverDto;
  selected: boolean;
  current: boolean;
  disabled: boolean;
  onSelect: () => void;
  roving: RovingProps;
}) {
  const photo = useCoverPhoto(cover, 'tile');
  const mark = selected ? 'Selected' : current ? 'Current cover' : null;
  return (
    <View style={styles.photo}>
      <Pressable
        role="radio"
        accessibilityRole="radio"
        accessibilityLabel={`${cover.altText ?? 'Photo'}, by ${cover.photographerName}${current ? ', current cover' : ''}`}
        accessibilityState={{ checked: selected, disabled }}
        aria-checked={selected}
        disabled={disabled}
        onPress={onSelect}
        {...roving}
        style={[styles.pick, selected && styles.picked]}
      >
        <View style={styles.thumb}>
          {photo.uri ? (
            <CoverImage uri={photo.uri} onError={photo.fail} />
          ) : (
            <Text variant="caption" color="muted">
              Preview unavailable
            </Text>
          )}
          {mark ? (
            <View style={[styles.mark, selected && styles.markSelected]}>
              {selected ? <Icon name="checkmark" size={14} color={colors.onPrimary} /> : null}
              <Text variant="caption" color={selected ? 'onPrimary' : 'text'}>
                {mark}
              </Text>
            </View>
          ) : null}
        </View>
      </Pressable>
      {/* Below the control, never inside it: its links are their own. */}
      <CoverCredit cover={cover} />
    </View>
  );
}

function PhotoGrid({
  items,
  selected,
  currentId,
  disabled,
  onSelect,
}: {
  items: TripCoverDto[];
  selected: string | null;
  currentId: string | null;
  disabled: boolean;
  onSelect: (cover: TripCoverDto) => void;
}) {
  const [width, setWidth] = useState(0);
  const columns = width > 0 ? photoColumns(width) : 2;
  const roving = useRovingFocus({
    values: items.map((i) => i.photoId),
    selected: selected ?? '',
    onSelect: (id) => {
      const cover = items.find((i) => i.photoId === id);
      if (cover) onSelect(cover);
    },
    kind: 'radio',
    disabled,
  });
  const cell = width > 0 ? Math.floor((width - spacing.md * (columns - 1)) / columns) : '47%';
  return (
    <View
      role="radiogroup"
      aria-label="Photos"
      accessibilityLabel="Photos"
      style={styles.grid}
      onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}
    >
      {items.map((cover) => (
        <View key={cover.photoId} style={{ width: cell }}>
          <Photo
            cover={cover}
            selected={selected === cover.photoId}
            current={currentId === cover.photoId}
            disabled={disabled}
            onSelect={() => onSelect(cover)}
            roving={roving(cover.photoId)}
          />
        </View>
      ))}
    </View>
  );
}

function CoverDialog({ first, live }: { first: TripDto; live: TripResult }) {
  const id = first.id;
  const userId = useAuth().user?.id ?? null;
  const trip = live.trip ?? first;
  const currentId = trip.cover?.photoId ?? null;
  const unreadableCover = trip.coverUnreadable === true;
  /** There is a cover to replace or remove, whether or not it can be shown. */
  const hasCover = currentId !== null || unreadableCover;
  const toast = useToast();
  const { confirm } = useAlert();
  const writes = useCoverWrites(id);
  const { windowHeight } = useLayout();
  const guard = useDiscardGuard(NO_DISCARD, { returnTo: coverHref(id) });
  const { setSaving } = guard;
  const pause = useCoverPause(userId);
  const [text, setText] = useState(() => defaultQuery(first));
  const [queryError, setQueryError] = useState<string | null>(null);
  const [choice, setChoice] = useState<TripCoverDto | null>(null);
  /** Photographs the server said cannot be chosen any more. */
  const [gone, setGone] = useState<readonly string[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [refused, setRefused] = useState<'role' | 'gone' | null>(null);
  /** What the last request asked for, for "Check again". */
  const asked = useRef<CoverIntent>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const busy = phase === 'saving' || phase === 'removing' || phase === 'checking';
  useEffect(() => {
    setSaving(busy);
  }, [busy, setSaving]);

  const search = useCoverSearch({
    userId,
    tripId: id,
    pausedBecause: pause.searchPaused,
    onRefused: pause.noteSearch,
    onTripLost: () => {
      writes.noteLost();
      setRefused('gone');
    },
    onForbidden: () => {
      writes.noteForbidden();
      setRefused('role');
    },
  });

  function runSearch() {
    const query = normalizeCoverQuery(text);
    if (!isCoverQuery(query)) {
      setQueryError('Type 2 to 100 characters to search.');
      return;
    }
    setQueryError(null);
    if (busy || pause.searchPaused !== null) return;
    // A search starts the photographs over: nothing no longer on screen stays picked. What is
    // still unconfirmed stays said.
    if (search.loading === null || query !== search.query) {
      setChoice(null);
      if (phase !== 'unconfirmed') setNotice(null);
    }
    search.search(query);
  }

  function finish(message: string) {
    guard.bypassGuard();
    if (guard.navigation.isFocused()) backToDetails(id);
    else if (guard.navigation.canGoBack()) guard.navigation.goBack();
    try {
      toast.success(message, { description: trip.name, id: `trip-cover:${id}` });
    } catch {
      // A toast is a courtesy.
    }
  }

  /** What an outcome means here. The dialog may be gone by now: then there is nothing to do. */
  function settle(outcome: CoverOutcome, intent: CoverIntent) {
    if (!mounted.current) return;
    if (outcome.kind !== 'done') setSaving(false);
    const removing = intent === null;
    switch (outcome.kind) {
      case 'done':
        finish(removing ? COVER_REMOVED_MESSAGE : COVER_SAVED_MESSAGE);
        return;
      case 'lost':
        setPhase('idle');
        setRefused('gone');
        return;
      case 'forbidden':
        setPhase('idle');
        setRefused('role');
        return;
      case 'notDone':
        setPhase('idle');
        setNotice(removing ? NOT_REMOVED_MESSAGE : NOT_SAVED_MESSAGE);
        return;
      case 'unreadable':
        setPhase('idle');
        setNotice(COVER_UNREADABLE_MESSAGE);
        return;
      case 'unconfirmed':
        setPhase('unconfirmed');
        setNotice(SAVE_UNCERTAIN_MESSAGE);
        return;
      case 'failed': {
        setPhase('idle');
        const message = describeCoverError(outcome.error, removing ? 'remove' : 'save');
        pause.noteChoice(outcome.error, message);
        if (message === PHOTO_GONE_MESSAGE && intent !== null) setGone((g) => [...g, intent]);
        setNotice(message);
        return;
      }
    }
  }

  async function run(intent: CoverIntent, next: Phase) {
    if (submitting.current) return;
    submitting.current = true;
    asked.current = intent;
    setNotice(null);
    setPhase(next);
    // A request under way holds the dialog from this moment, not from the next render.
    setSaving(true);
    try {
      settle(await writes.send(intent), intent);
    } finally {
      submitting.current = false;
    }
  }

  async function checkAgain() {
    if (submitting.current) return;
    submitting.current = true;
    setPhase('checking');
    setSaving(true);
    try {
      settle(await writes.check(asked.current), asked.current);
    } finally {
      submitting.current = false;
    }
  }

  const unusable = choice === null || choice.photoId === currentId || gone.includes(choice.photoId);

  function save() {
    if (unusable || phase !== 'idle' || pause.choicePaused !== null) return;
    void run(choice.photoId, 'saving');
  }

  async function remove() {
    if (phase !== 'idle' || submitting.current) return;
    const confirmed = await confirm({
      variant: 'danger',
      title: 'Remove this cover?',
      description: 'The trip goes back to its plain cover. Nothing else about it changes.',
      confirmLabel: 'Remove cover',
      cancelLabel: 'Keep cover',
      defaultFocus: 'cancel',
    });
    if (confirmed && mounted.current) await run(null, 'removing');
  }

  const close = () =>
    void guard.requestClose(() => {
      if (refused === 'gone' || live.unavailable) router.navigate('/');
      else backToDetails(id);
    });

  const title = hasCover ? 'Change cover' : 'Add cover';
  const gate =
    live.unavailable || refused === 'gone'
      ? 'gone'
      : refused === 'role' || !isTripOwner(trip, userId)
        ? 'role'
        : null;
  if (gate) {
    return (
      <ModalSheet title={title} onClose={close}>
        <EmptyState
          title={gate === 'role' ? OWNER_ONLY_TITLE : 'Trip not found'}
          description={gate === 'role' ? OWNER_ONLY_DESCRIPTION : TRIP_UNAVAILABLE_MESSAGE}
          action={<Button label={gate === 'role' ? 'Close' : 'Back to My Trips'} onPress={close} />}
        />
      </ModalSheet>
    );
  }

  const status =
    search.loading === 'first'
      ? 'Searching…'
      : search.query === null
        ? 'Press Search to see photos.'
        : search.items.length > 0
          ? `${search.items.length} ${search.items.length === 1 ? 'photo' : 'photos'}`
          : search.page > 0
            ? 'No photos found. Try other words.'
            : '';

  return (
    <ModalSheet
      title={title}
      // A short window has no room to spare for it: the photos need it.
      subtitle={windowHeight < 500 ? undefined : 'Pick a photo of your destination, then save.'}
      onClose={close}
      closeDisabled={busy}
      footer={
        <View style={styles.footer}>
          {notice ? <Banner tone="error" message={notice} /> : null}
          <View role="status">
            {choice ? (
              <Text variant="caption" color="muted">
                {choice.photoId === currentId
                  ? 'This photo is already the cover.'
                  : `Selected photo by ${choice.photographerName}.`}
              </Text>
            ) : null}
          </View>
          <View style={styles.actions}>
            {hasCover ? (
              <Button
                label="Remove cover"
                variant="ghost"
                tone="danger"
                onPress={() => void remove()}
                loading={phase === 'removing'}
                inactive={phase !== 'idle' && phase !== 'removing'}
              />
            ) : null}
            <View style={styles.confirm}>
              <Button label="Cancel" variant="secondary" onPress={close} inactive={busy} />
              {phase === 'unconfirmed' || phase === 'checking' ? (
                <Button
                  label="Check again"
                  onPress={() => void checkAgain()}
                  loading={phase === 'checking'}
                />
              ) : (
                <Button
                  label="Save cover"
                  onPress={save}
                  loading={phase === 'saving'}
                  // Not `disabled`: the focus may be on it when it stops being usable.
                  inactive={unusable || pause.choicePaused !== null || phase === 'removing'}
                />
              )}
            </View>
          </View>
        </View>
      }
    >
      <View style={styles.body}>
        {unreadableCover ? (
          <Text color="muted">
            {"The saved cover can't be shown. You can replace it or remove it."}
          </Text>
        ) : null}
        <View style={styles.searchRow}>
          <View style={styles.field}>
            <TextField
              label="Search photos"
              value={text}
              onChangeText={(value) => {
                setText(value);
                setQueryError(null);
              }}
              error={queryError}
              maxLength={COVER_QUERY_MAX}
              returnKeyType="search"
              blurOnSubmit={false}
              onSubmitEditing={runSearch}
            />
          </View>
          <View style={styles.searchButton}>
            <Button
              label="Search"
              variant="secondary"
              onPress={runSearch}
              loading={search.loading === 'first'}
              inactive={busy || pause.searchPaused !== null}
            />
          </View>
        </View>
        <View role="status">{status ? <Text color="muted">{status}</Text> : null}</View>
        {pause.searchPaused && pause.searchPaused !== notice ? (
          <Banner tone="error" message={pause.searchPaused} />
        ) : search.failure ? (
          <Banner tone="error" message={search.failure} />
        ) : null}
        {search.items.length > 0 ? (
          <PhotoGrid
            items={search.items}
            selected={choice?.photoId ?? null}
            currentId={currentId}
            disabled={busy}
            onSelect={(cover) => {
              setChoice(cover);
              // While unconfirmed, only a successful read brings saving back.
              if (phase !== 'unconfirmed') {
                setNotice(gone.includes(cover.photoId) ? PHOTO_GONE_MESSAGE : null);
              }
            }}
          />
        ) : null}
        {search.totalPages > 1 ? (
          <Button
            label={search.hasMore ? 'Load more' : 'No more photos'}
            variant="ghost"
            onPress={search.more}
            loading={search.loading === 'more'}
            inactive={!search.hasMore || busy || pause.searchPaused !== null}
          />
        ) : null}
      </View>
    </ModalSheet>
  );
}

function Loader({ id }: { id: string }) {
  const focused = useIsFocused();
  const result = useTrip(id, { verify: true, enabled: focused });
  const userId = useAuth().user?.id ?? null;
  const owned = result.trip && isTripOwner(result.trip, userId) ? result.trip : undefined;
  const [shown, setShown] = useState<TripDto | undefined>(owned);
  if (!shown && owned) setShown(owned);

  if (shown) return <CoverDialog first={shown} live={result} />;

  const close = () => {
    if (result.unavailable) router.navigate('/');
    else backToDetails(id);
  };
  let content;
  if (result.unavailable) {
    content = (
      <EmptyState
        title="Trip not found"
        description={TRIP_UNAVAILABLE_MESSAGE}
        action={<Button label="Back to My Trips" onPress={close} />}
      />
    );
  } else if (result.verified && result.trip) {
    content = (
      <EmptyState
        title={OWNER_ONLY_TITLE}
        description={OWNER_ONLY_DESCRIPTION}
        action={<Button label="Close" onPress={close} />}
      />
    );
  } else if (result.error || result.refreshFailed) {
    content = (
      <LoadError
        title="Could not load this trip"
        description="Check your connection and try again."
        onRetry={result.refetch}
      />
    );
  } else {
    content = <EmptyState loading title="Loading trip" />;
  }
  return (
    <ModalSheet title="Trip cover" onClose={close}>
      {content}
    </ModalSheet>
  );
}

/** The cover dialog, over the trip's page (a transparent modal, like Edit trip). Owner only. */
export function CoverScreen() {
  useLockTabBar();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const userId = useAuth().user?.id ?? null;
  // Keyed by account too: no search or selection carries over to another user or trip.
  return <Loader key={`${userId}:${id}`} id={id} />;
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
  searchRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  field: { flex: 1, minWidth: 0 },
  // Level with the input, below the field's label.
  searchButton: { paddingTop: 26 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  photo: { gap: spacing.xs },
  pick: { borderWidth: 3, borderColor: 'transparent', borderRadius: radii.md, cursor: 'pointer' },
  picked: { borderColor: colors.primary },
  thumb: {
    width: '100%',
    aspectRatio: 16 / 9,
    overflow: 'hidden',
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceMuted,
  },
  mark: {
    position: 'absolute',
    top: spacing.xs,
    left: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
  },
  markSelected: { backgroundColor: colors.primary },
  footer: { gap: spacing.sm },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  confirm: { flexDirection: 'row', gap: spacing.sm, marginLeft: 'auto' },
});
