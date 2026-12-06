import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ActivityDto } from '@/api/activities';
import { ApiError } from '@/api/client';
import { suggestDayOrder, type DayOrderReason, type DayOrderSuggestionDto } from '@/api/dayOrder';
import { describeError, TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { LoadError } from '@/components/LoadError';
import { MenuList } from '@/components/MenuList';
import { ModalSheet } from '@/components/ModalSheet';
import { useCoverTabBar, useLockTabBar } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import {
  editActivityHref,
  itineraryHref,
  optimizeDayHref,
  parseView,
} from '@/features/itinerary/hrefs';
import { dropItinerary } from '@/features/itinerary/itineraryCache';
import { formatWait } from '@/features/itinerary/routeLogic';
import { useActivities } from '@/features/itinerary/useActivities';
import { useActivityWrites } from '@/features/itinerary/useActivityWrites';
import { useSecondsLeft } from '@/features/itinerary/useDayRoutes';
import type { RouteWait } from '@/features/itinerary/routeCache';
import { parseIsoParts } from '@/features/trips/dates';
import { formatShortDate } from '@/features/trips/format';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { colors, radii, spacing } from '@/theme';

import { matchesDay, savingDetail, savingTitle, startChoices } from './dayOrderLogic';
import { dayOrderKeys } from './planningCache';

/** The width of the dialog's content from which the two orders stand side by side. */
export const SIDE_BY_SIDE_MIN_WIDTH = 400;
/** Used when a refusal does not say how long to wait. */
const DEFAULT_WAIT_SECONDS = 60;

export const CHANGED_MESSAGE =
  'The day changed since this suggestion, so nothing was applied. Ask for a new one.';
export const NOT_RELOADED_MESSAGE =
  "Nothing was applied, and we couldn't reload the itinerary. Check your connection, then ask again.";
export const REJECTED_MESSAGE =
  'This suggestion can no longer be applied, and nothing was changed. Ask for a new one.';
export const IN_PLACE_MESSAGE =
  "The day is already in this order, so nothing was changed. That doesn't show it is still the shortest: check again to compare.";
/** There is nothing typed here to ask about: only a running apply holds the dialog. */
const NO_DISCARD = { title: 'Discard changes?', description: '' };
export const STRAIGHT_LINE_NOTE =
  'Straight-line estimates between locations, not walking or driving distances.';

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * "Optimize day", a dialog over the itinerary. Keyed by account, trip and day: a suggestion never
 * carries over to another of any of them, and closing the dialog forgets it.
 */
export function OptimizeDayScreen() {
  useLockTabBar();
  // A comparison needs the height: the sheet reaches the bottom edge on a phone.
  useCoverTabBar();
  const params = useLocalSearchParams<{ id: string; day?: string; view?: string }>();
  const tripId = first(params.id) as string;
  const day = first(params.day);
  const date = day && parseIsoParts(day) ? day : null;
  const userId = useAuth().user?.id ?? null;
  return (
    <OptimizeDay
      key={`${userId}:${tripId}:${date}`}
      userId={userId}
      tripId={tripId}
      date={date}
      view={parseView(params.view)}
    />
  );
}

type Phase =
  | { kind: 'setup'; problem?: string }
  | { kind: 'result'; suggestion: DayOrderSuggestionDto; problem?: string }
  | { kind: 'stale'; message: string }
  | { kind: 'inPlace' }
  /** Done: the dialog is on its way out. */
  | { kind: 'applied' }
  | { kind: 'uncertain'; suggestion: DayOrderSuggestionDto; refreshed: boolean; applied?: boolean };

function OptimizeDay({
  userId,
  tripId,
  date,
  view,
}: {
  userId: string | null;
  tripId: string;
  date: string | null;
  view: ReturnType<typeof parseView>;
}) {
  const focused = useIsFocused();
  const client = useQueryClient();
  const toast = useToast();
  const [gone, setGone] = useState(false);
  const list = useActivities(tripId, { enabled: focused && !gone });
  const lost = gone || list.unavailable;
  useEffect(() => {
    if (lost) dropItinerary(client, userId, tripId);
  }, [lost, client, userId, tripId]);

  const writes = useActivityWrites(tripId);
  const [phase, setPhase] = useState<Phase>({ kind: 'setup' });
  const [asking, setAsking] = useState(false);
  // While an apply is on its way the dialog stays: Close, Escape and Back (hardware or browser)
  // do nothing, and a switch of tab comes back, so that its outcome is seen.
  const guard = useDiscardGuard(NO_DISCARD, {
    returnTo: optimizeDayHref(tripId, date ?? '', view),
  });
  const { saving: sending, setSaving: setSending } = guard;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [chosen, setChosen] = useState<string | null>(null);
  const sendingNow = useRef(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const { data: wait } = useQuery<RouteWait>({
    queryKey: dayOrderKeys.wait(userId),
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const secondsLeft = useSecondsLeft(wait ?? null);

  const activities = list.activities;
  const byId = new Map((activities ?? []).map((a) => [a.id, a]));
  const choices = activities && date ? startChoices(activities, date) : [];
  // A start that can no longer come first is forgotten.
  const start = choices.some((a) => a.id === chosen) ? chosen : null;
  // Someone changed the day while the suggestion was being read: it is not offered any more.
  if (
    phase.kind === 'result' &&
    activities &&
    !sending &&
    !matchesDay(phase.suggestion, activities)
  ) {
    setPhase({ kind: 'stale', message: CHANGED_MESSAGE });
  }

  const close = () => {
    if (lost) router.navigate('/');
    else router.dismissTo(itineraryHref(tripId, date, view));
  };

  async function ask() {
    if (!userId || !date || asking || sendingNow.current || secondsLeft > 0) return;
    const controller = new AbortController();
    request.current = controller;
    setAsking(true);
    setPhase({ kind: 'setup' });
    try {
      const suggestion = await suggestDayOrder(
        tripId,
        { date, ...(start ? { startActivityId: start } : null) },
        controller.signal,
        userId,
      );
      if (controller.signal.aborted) return;
      // It may know of a change this screen has not read yet.
      if (!activities || !matchesDay(suggestion, activities)) await writes.readAgain(userId);
      if (controller.signal.aborted) return;
      setPhase({ kind: 'result', suggestion });
    } catch (error) {
      if (controller.signal.aborted) return;
      const failure = error instanceof ApiError ? error : null;
      // The session layer deals with these.
      if (failure?.kind === 'session_changed' || failure?.kind === 'session_expired') return;
      if (failure?.status === 429) {
        const from = Date.now();
        const seconds = failure.retryAfterSeconds ?? DEFAULT_WAIT_SECONDS;
        client.setQueryDefaults(['day-order'], { gcTime: Infinity });
        client.setQueryData<RouteWait>(dayOrderKeys.wait(userId), {
          from,
          until: from + seconds * 1000,
        });
        return;
      }
      if (failure?.status === 404) {
        // The itinerary's own read says whether the trip is still there.
        list.refetch();
      }
      if (failure?.fieldErrors.some((e) => e.field === 'startActivityId')) {
        setChosen(null);
        list.refetch();
        setPhase({
          kind: 'setup',
          problem: 'That activity can no longer start the day. Choose another and try again.',
        });
        return;
      }
      setPhase({
        kind: 'setup',
        problem: `Couldn't get a suggestion. ${describeError(error)}`,
      });
    } finally {
      if (!controller.signal.aborted) setAsking(false);
    }
  }

  async function apply(suggestion: DayOrderSuggestionDto) {
    if (sendingNow.current) return;
    sendingNow.current = true;
    setSending(true);
    try {
      // Exactly what was suggested, with the snapshot as the server sent it.
      const outcome = await writes.applySuggestion({
        date: suggestion.date,
        activityIds: suggestion.proposedIds,
        snapshot: suggestion.snapshot,
      });
      switch (outcome.kind) {
        case 'applied':
          // Said before the order on screen stops matching the proposal: it is not "changed".
          setPhase({ kind: 'applied' });
          try {
            toast.success('New order applied');
          } catch {
            // A toast is a courtesy.
          }
          if (!mounted.current) return;
          guard.bypassGuard();
          close();
          return;
        case 'inPlace':
          setPhase({ kind: 'inPlace' });
          return;
        case 'conflict':
          setPhase({
            kind: 'stale',
            message: outcome.refreshed ? CHANGED_MESSAGE : NOT_RELOADED_MESSAGE,
          });
          return;
        case 'rejected':
          setPhase({ kind: 'stale', message: REJECTED_MESSAGE });
          return;
        case 'uncertain':
          setPhase({
            kind: 'uncertain',
            suggestion,
            refreshed: outcome.refreshed,
            applied: outcome.applied,
          });
          return;
        case 'unavailable':
          setGone(true);
          return;
        case 'failed':
          setPhase({
            kind: 'result',
            suggestion,
            problem: `Not applied. ${describeError(outcome.error)}`,
          });
          return;
        case 'ignored':
          setPhase({
            kind: 'result',
            suggestion,
            problem: 'Another change to the order is being saved. Try again in a moment.',
          });
          return;
      }
    } finally {
      sendingNow.current = false;
      setSending(false);
    }
  }

  const subtitle = date ? (formatShortDate(date) ?? date) : undefined;
  const sheet = (body: ReactNode, footer?: ReactNode) => (
    <ModalSheet
      title="Optimize day"
      subtitle={subtitle}
      onClose={close}
      closeDisabled={sending}
      dismissOnBackdrop={false}
      footer={footer}
      compactFooter
    >
      <View style={styles.body}>{body}</View>
    </ModalSheet>
  );
  const closeButton = <Button label="Close" variant="secondary" onPress={close} />;

  if (lost) {
    return sheet(
      <EmptyState
        title="Trip not found"
        description={TRIP_UNAVAILABLE_MESSAGE}
        action={<Button label="Back to My Trips" onPress={close} />}
      />,
    );
  }
  if (!date) {
    return sheet(<Text color="muted">Choose a day in the itinerary first.</Text>, closeButton);
  }
  if (!activities) {
    return sheet(
      list.failed ? (
        <LoadError
          title="Could not load the itinerary"
          description="Check your connection and try again."
          onRetry={list.refetch}
        />
      ) : (
        <EmptyState loading title="Loading itinerary" />
      ),
      closeButton,
    );
  }

  const askLabel = (label: string) =>
    secondsLeft > 0 ? `Try again in ${formatWait(secondsLeft)}` : label;
  const askButton = (label: string) => (
    <Button
      label={askLabel(label)}
      onPress={() => void ask()}
      loading={asking}
      inactive={secondsLeft > 0}
    />
  );
  const waiting =
    secondsLeft > 0 ? (
      <Banner
        tone="warning"
        message="Too many suggestions were requested. Nothing was changed; you can still reorder by hand."
        announce
      />
    ) : null;

  switch (phase.kind) {
    case 'setup':
      return sheet(
        <>
          <Text>
            Looks for a shorter order for the activities without a time. Timed, completed and
            cancelled activities stay where they are.
          </Text>
          <Text variant="caption" color="muted">
            {STRAIGHT_LINE_NOTE} Nothing changes until you apply it.
          </Text>
          {choices.length > 1 ? (
            <StartPicker choices={choices} value={start} disabled={asking} onChange={setChosen} />
          ) : null}
          {phase.problem ? <Banner tone="error" message={phase.problem} /> : null}
          {waiting}
        </>,
        <FormActions
          primary={askButton('Suggest order')}
          cancel={<Button label="Cancel" variant="secondary" onPress={close} />}
        />,
      );
    case 'stale':
      return sheet(
        <>
          <Banner tone="warning" message={phase.message} announce />
          {waiting}
        </>,
        <FormActions primary={askButton('Suggest again')} cancel={closeButton} />,
      );
    case 'applied':
      return sheet(<Text>New order applied.</Text>, closeButton);
    case 'inPlace':
      return sheet(
        <>
          <Banner tone="info" message={IN_PLACE_MESSAGE} announce />
          {waiting}
        </>,
        <FormActions primary={askButton('Check again')} cancel={closeButton} />,
      );
    case 'uncertain': {
      const message = phase.applied
        ? "We didn't get an answer, but the day now shows the suggested order."
        : phase.refreshed
          ? "We couldn't confirm the order was applied. The day doesn't show it right now. Trying again is safe."
          : "We couldn't confirm the order was applied, or reload the itinerary. Trying again is safe.";
      return sheet(
        <Banner tone={phase.applied ? 'info' : 'warning'} message={message} announce />,
        phase.applied ? (
          closeButton
        ) : (
          <FormActions
            primary={
              <Button
                label="Try again"
                accessibilityLabel="Try applying the order again"
                loading={sending}
                onPress={() => void apply(phase.suggestion)}
              />
            }
            cancel={<Button label="Close" variant="secondary" onPress={close} inactive={sending} />}
          />
        ),
      );
    }
    case 'result': {
      const { suggestion, problem } = phase;
      if (suggestion.status !== 'SUGGESTED') {
        return sheet(
          <NoSuggestion
            suggestion={suggestion}
            byId={byId}
            startId={start}
            onEdit={(id) => router.replace(editActivityHref(tripId, id, date, view))}
          />,
          choices.length > 1 && suggestion.status === 'NO_IMPROVEMENT' ? (
            <FormActions
              primary={<Button label="Close" onPress={close} />}
              cancel={
                <Button
                  label="Change start"
                  variant="secondary"
                  onPress={() => setPhase({ kind: 'setup' })}
                />
              }
            />
          ) : (
            closeButton
          ),
        );
      }
      return sheet(
        <>
          {problem ? <Banner tone="error" message={problem} /> : null}
          <Comparison suggestion={suggestion} byId={byId} startId={start} />
        </>,
        <FormActions
          primary={
            <Button
              label="Apply order"
              loading={sending}
              inactive={writes.busy.has('order')}
              onPress={() => void apply(suggestion)}
            />
          }
          cancel={<Button label="Dismiss" variant="secondary" onPress={close} inactive={sending} />}
        />,
      );
    }
  }
}

/** Which activity should come first. Optional: "Any" leaves it to the search. */
function StartPicker({
  choices,
  value,
  disabled,
  onChange,
}: {
  choices: readonly ActivityDto[];
  value: string | null;
  disabled: boolean;
  onChange: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const current = choices.find((a) => a.id === value)?.title ?? 'Any activity';
  return (
    <View style={styles.start}>
      <Text variant="label">Start with (optional)</Text>
      <View style={styles.startButton}>
        <Button
          ref={trigger}
          variant="secondary"
          label={`${current} ▾`}
          accessibilityLabel={`Start with: ${current}`}
          expanded={open}
          disabled={disabled}
          onPress={() => setOpen(!open)}
        />
      </View>
      {open ? (
        <MenuList
          label="Start with"
          trigger={trigger}
          onClose={() => setOpen(false)}
          options={[
            {
              key: '',
              label: 'Any activity',
              checked: value === null,
              onSelect: () => onChange(null),
            },
            ...choices.map((a) => ({
              key: a.id,
              label: a.title,
              checked: a.id === value,
              onSelect: () => onChange(a.id),
            })),
          ]}
        />
      ) : null}
    </View>
  );
}

const titleOf = (byId: ReadonlyMap<string, ActivityDto>, id: string) =>
  byId.get(id)?.title ?? 'Activity no longer listed';

/** Puts the focus on what has just replaced the buttons that were pressed (web). */
function useFocusOnShow() {
  const ref = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    const node = ref.current as unknown as { focus?: () => void } | null;
    node?.focus?.();
  }, []);
  return ref;
}

function Headline({ title, detail }: { title: string; detail?: string }) {
  const ref = useFocusOnShow();
  return (
    <View ref={ref} tabIndex={-1} style={styles.headline}>
      <Text variant="heading" accessibilityRole="header" aria-level={3}>
        {title}
      </Text>
      {detail ? (
        <Text variant="caption" color="muted">
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

function Comparison({
  suggestion,
  byId,
  startId,
}: {
  suggestion: DayOrderSuggestionDto;
  byId: ReadonlyMap<string, ActivityDto>;
  startId: string | null;
}) {
  const [width, setWidth] = useState(0);
  const beside = width >= SIDE_BY_SIDE_MIN_WIDTH;
  const anchor = suggestion.anchorActivityId;
  const anchorTime = anchor ? byId.get(anchor)?.startTime : null;
  const timed = suggestion.excluded.some((e) => e.reason === 'TIMED');
  const column = (title: string, ids: readonly string[]) => (
    <View style={beside ? styles.column : undefined}>
      <Text variant="label" color="muted">
        {title}
      </Text>
      <View role="list" aria-label={title} accessibilityLabel={title}>
        {ids.map((id, i) => {
          const status = byId.get(id)?.status;
          const note =
            status === 'COMPLETED'
              ? 'Completed · stays here'
              : status === 'CANCELLED'
                ? 'Cancelled · stays here'
                : id === startId && title === 'Suggested order'
                  ? 'Start you chose'
                  : null;
          return (
            <View
              key={id}
              role="listitem"
              accessible
              accessibilityLabel={`${i + 1}. ${titleOf(byId, id)}${note ? `. ${note}` : ''}`}
              style={styles.row}
            >
              <View style={[styles.number, note !== null && styles.numberFixed]}>
                <Text variant="caption" color={note ? 'muted' : 'onPrimarySoft'}>
                  {i + 1}
                </Text>
              </View>
              <View style={styles.rowText}>
                <Text variant="label" numberOfLines={3} color={note ? 'muted' : 'text'}>
                  {titleOf(byId, id)}
                </Text>
                {note ? (
                  <Text variant="caption" color="muted">
                    {note}
                  </Text>
                ) : null}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
  return (
    <>
      <Headline
        title={savingTitle(suggestion.savedMeters ?? 0)}
        detail={`${savingDetail(suggestion.savedPercent ?? 0, suggestion.currentMeters ?? 0, suggestion.proposedMeters ?? 0)}. ${STRAIGHT_LINE_NOTE}`}
      />
      {anchor || timed ? (
        <Text variant="caption" color="muted">
          {anchor
            ? `Measured from “${titleOf(byId, anchor)}”${anchorTime ? ` (${anchorTime})` : ''}. Timed activities keep their times.`
            : 'Timed activities keep their times.'}
        </Text>
      ) : null}
      <View
        style={beside ? styles.columns : styles.stacked}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      >
        {column('Current order', suggestion.currentIds)}
        {column('Suggested order', suggestion.proposedIds)}
      </View>
    </>
  );
}

const REASON_TEXT: Record<DayOrderReason, { title: string; detail: string }> = {
  NOTHING_TO_REORDER: {
    title: 'Nothing to reorder',
    detail: 'This day needs at least two planned activities without a time.',
  },
  TRANSPORT_ACTIVITY: {
    title: 'This day includes transport',
    detail:
      'Transport takes you somewhere else, so comparing straight lines would mislead. You can still reorder by hand.',
  },
  MISSING_LOCATION: {
    title: 'Some locations are missing',
    detail: 'Add a location to these activities, then try again.',
  },
  NO_SHORTER_ORDER: {
    title: 'No shorter order found',
    detail: 'The present order is already a good one by straight-line distance.',
  },
  SAVING_TOO_SMALL: {
    title: 'Not worth changing',
    detail: 'A shorter order would save less than 300 m or 10% of the straight-line distance.',
  },
};

function NoSuggestion({
  suggestion,
  byId,
  startId,
  onEdit,
}: {
  suggestion: DayOrderSuggestionDto;
  byId: ReadonlyMap<string, ActivityDto>;
  /** The activity that was asked to come first, if any. */
  startId: string | null;
  onEdit: (activityId: string) => void;
}) {
  // With a first activity required, the answer is only about the orders that begin with it.
  const aboutStart = startId !== null && suggestion.status === 'NO_IMPROVEMENT';
  const words = aboutStart
    ? {
        title: 'No worthwhile order from this start',
        detail: `No order beginning with “${titleOf(byId, startId)}” saves at least 300 m and 10%. Another start, or any activity, may do better.`,
      }
    : REASON_TEXT[suggestion.reason as DayOrderReason];
  const missing = suggestion.reason === 'MISSING_LOCATION';
  return (
    <>
      <Headline title={words.title} detail={words.detail} />
      {suggestion.blockingActivityIds.length > 0 ? (
        <View
          role="list"
          aria-label="Activities in the way"
          accessibilityLabel="Activities in the way"
        >
          {suggestion.blockingActivityIds.map((id) => (
            <View key={id} role="listitem" style={styles.blocker}>
              <Text variant="label" style={styles.rowText}>
                {titleOf(byId, id)}
              </Text>
              {missing && byId.has(id) ? (
                <Button
                  label="Edit"
                  accessibilityLabel={`Edit ${titleOf(byId, id)}`}
                  variant="ghost"
                  onPress={() => onEdit(id)}
                />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
  start: { gap: spacing.xs },
  startButton: { alignSelf: 'flex-start', maxWidth: '100%' },
  headline: { gap: spacing.xs, borderRadius: radii.md },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg },
  stacked: { gap: spacing.lg },
  column: { flex: 1, minWidth: 0 },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  number: {
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberFixed: { backgroundColor: colors.surfaceMuted },
  rowText: { flex: 1, minWidth: 0 },
  blocker: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
});
