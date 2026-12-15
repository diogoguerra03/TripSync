import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { ApiError } from '@/api/client';
import { describeError, TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import {
  INTERESTS,
  suggestItinerary,
  type ApplicationInput,
  type Interest,
  type Pace,
  type SuggestionsDto,
} from '@/api/suggestions';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { FormActions } from '@/components/FormActions';
import { LoadError } from '@/components/LoadError';
import { ModalSheet } from '@/components/ModalSheet';
import { useCoverTabBar, useLockTabBar } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { parseView, itineraryHref, suggestActivitiesHref } from '@/features/itinerary/hrefs';
import { tripDays } from '@/features/itinerary/grouping';
import { dropItinerary } from '@/features/itinerary/itineraryCache';
import type { RouteWait } from '@/features/itinerary/routeCache';
import { formatWait } from '@/features/itinerary/routeLogic';
import { useActivities } from '@/features/itinerary/useActivities';
import { useActivityWrites } from '@/features/itinerary/useActivityWrites';
import { useSecondsLeft } from '@/features/itinerary/useDayRoutes';
import { newClientKey } from '@/features/expenses/clientKey';
import { parseIsoParts } from '@/features/trips/dates';
import { countryName } from '@/features/trips/countries';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { useTrip } from '@/features/trips/useTrip';
import { spacing } from '@/theme';

import { suggestionKeys } from './suggestionCache';
import {
  ALREADY_APPLIED_MESSAGE,
  FAILED_MESSAGE,
  LIMIT_MESSAGE,
  NOT_RELOADED_NOTE,
  STALE_MESSAGES,
  UNCERTAIN_MESSAGE,
  addLabel,
  addedTitle,
  allIds,
  countLabel,
  generateFailure,
  missingInterestsNote,
} from './suggestionLogic';
import { SuggestionReview } from './SuggestionReview';
import { SuggestionSetup } from './SuggestionSetup';

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const DEFAULT_INTERESTS: Interest[] = ['landmarks', 'food'];

/** One confirmation: exactly what is sent, and again if its outcome is not known. */
type Attempt = { input: ApplicationInput; count: number };

type Phase =
  | { kind: 'setup'; problem?: string }
  | { kind: 'generating' }
  | { kind: 'empty' }
  | { kind: 'review'; problem?: string }
  | { kind: 'stale'; message: string }
  | { kind: 'notice'; message: string }
  | { kind: 'uncertain'; attempt: Attempt }
  /** Done: the dialog is on its way out. */
  | { kind: 'applied' };

const DISCARD_REVIEW = {
  title: 'Discard these suggestions?',
  description: 'Nothing has been added. You would have to ask for suggestions again.',
  confirmLabel: 'Discard',
  cancelLabel: 'Keep them',
};
const DISCARD_UNCERTAIN = {
  title: 'Close without confirming?',
  description:
    'The activities may or may not have been added. Check the itinerary afterwards before suggesting again.',
  confirmLabel: 'Close anyway',
  cancelLabel: 'Stay',
};

/**
 * "Suggest activities", a dialog over the itinerary. Keyed by account and trip: nothing carries over
 * to another of them, and closing the dialog forgets the suggestions and their proposal (which is
 * kept here, in memory, and nowhere else).
 */
export function SuggestActivitiesScreen() {
  useLockTabBar();
  // A list of suggestions needs the height: the sheet reaches the bottom edge on a phone.
  useCoverTabBar();
  const params = useLocalSearchParams<{ id: string; day?: string; view?: string }>();
  const tripId = first(params.id) as string;
  const day = first(params.day);
  const userId = useAuth().user?.id ?? null;
  return (
    <SuggestActivities
      key={`${userId}:${tripId}`}
      userId={userId}
      tripId={tripId}
      day={day && parseIsoParts(day) ? day : null}
      view={parseView(params.view)}
    />
  );
}

function SuggestActivities({
  userId,
  tripId,
  day,
  view,
}: {
  userId: string | null;
  tripId: string;
  day: string | null;
  view: ReturnType<typeof parseView>;
}) {
  const focused = useIsFocused();
  const client = useQueryClient();
  const toast = useToast();
  const [gone, setGone] = useState(false);
  const tripResult = useTrip(tripId, { enabled: focused && !gone });
  const list = useActivities(tripId, { enabled: focused && !gone && !tripResult.unavailable });
  const lost = gone || tripResult.unavailable || list.unavailable;
  useEffect(() => {
    if (lost) dropItinerary(client, userId, tripId);
  }, [lost, client, userId, tripId]);
  const writes = useActivityWrites(tripId);

  const trip = tripResult.trip;
  const days = trip ? tripDays(trip.startDate, trip.endDate) : [];

  // What to ask for. The day being looked at is the first choice.
  const [dates, setDates] = useState<string[] | null>(null);
  const [pace, setPace] = useState<Pace>('balanced');
  const [interests, setInterests] = useState<Interest[]>(DEFAULT_INTERESTS);
  const chosenDates = (dates ?? (day && days.includes(day) ? [day] : days.slice(0, 1))).filter(
    (d) => days.includes(d),
  );

  const [phase, setPhase] = useState<Phase>({ kind: 'setup' });
  // The suggestions being looked at, with the proposal that can add them. In memory only.
  const [answer, setAnswer] = useState<SuggestionsDto | null>(null);
  // What the user keeps. Everything is kept until they say otherwise.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const asking = phase.kind === 'generating';
  // How tall the choices were: the wait for the answer takes the same room.
  const [setupHeight, setSetupHeight] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const discard = phase.kind === 'uncertain' ? DISCARD_UNCERTAIN : DISCARD_REVIEW;
  // While an application is on its way the dialog stays: Close, Escape and Back do nothing, and
  // a switch of tab comes back, so that its outcome is seen.
  const guard = useDiscardGuard(discard, { returnTo: suggestActivitiesHref(tripId, day, view) });
  const { saving: sending, setSaving: setSending, setDirty } = guard;
  const holding = phase.kind === 'review' || phase.kind === 'uncertain';
  useEffect(() => {
    setDirty(holding);
  }, [holding, setDirty]);
  const sendingNow = useRef(false);

  // The server's own wait, for the whole account.
  const { data: wait } = useQuery<RouteWait>({
    queryKey: suggestionKeys.wait(userId),
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const secondsLeft = useSecondsLeft(wait ?? null);

  // Where the focus goes when what the dialog shows is replaced: the control pressed is gone.
  const heading = useRef<ComponentRef<typeof View>>(null);
  const shown = useRef(phase.kind);
  useEffect(() => {
    if (shown.current === phase.kind) return;
    shown.current = phase.kind;
    if (Platform.OS !== 'web') return;
    (
      heading.current as unknown as { focus?: (o: { preventScroll: boolean }) => void } | null
    )?.focus?.({ preventScroll: true });
  }, [phase.kind]);

  const close = () => {
    if (lost) router.navigate('/');
    else router.dismissTo(itineraryHref(tripId, day, view));
  };

  const valid = chosenDates.length > 0 && interests.length > 0;

  async function generate() {
    if (!userId || !valid || asking || sendingNow.current || secondsLeft > 0) return;
    const controller = new AbortController();
    request.current = controller;
    // What was suggested before is not kept: another request is a new set of suggestions.
    setAnswer(null);
    setPhase({ kind: 'generating' });
    try {
      const found = await suggestItinerary(
        tripId,
        {
          dates: [...chosenDates].sort(),
          pace,
          interests: INTERESTS.filter((i) => interests.includes(i)),
        },
        controller.signal,
        userId,
      );
      if (controller.signal.aborted || !mounted.current) return;
      setAnswer(found);
      if (!found.proposal) {
        setPhase({ kind: 'empty' });
        return;
      }
      setKept(new Set(allIds(found)));
      setPhase({ kind: 'review' });
    } catch (error) {
      if (controller.signal.aborted || !mounted.current) return;
      const failure = generateFailure(error);
      if (failure.kind === 'silent') {
        setPhase({ kind: 'setup' });
        return;
      }
      if (failure.kind === 'trip') {
        // The itinerary's own read says whether the trip is still there.
        list.refetch();
        setPhase({
          kind: 'setup',
          problem: 'This trip could not be found. Check that you still have access to it.',
        });
        return;
      }
      if (failure.wait !== undefined) {
        const from = Date.now();
        client.setQueryDefaults(['suggestions'], { gcTime: Infinity });
        client.setQueryData<RouteWait>(suggestionKeys.wait(userId), {
          from,
          until: from + failure.wait * 1000,
        });
      }
      setPhase({ kind: 'setup', problem: failure.message });
    }
  }

  async function apply(attempt: Attempt, retry = false) {
    if (sendingNow.current) return;
    sendingNow.current = true;
    setSending(true);
    try {
      const outcome = await writes.addSuggestions(attempt.input);
      if (!mounted.current && outcome.kind !== 'added') return;
      switch (outcome.kind) {
        case 'added':
          setPhase({ kind: 'applied' });
          try {
            toast.success(addedTitle(outcome.count), {
              description: 'They have no set time yet. Open one to adjust it.',
            });
          } catch {
            // A toast is a courtesy.
          }
          if (!mounted.current) return;
          guard.bypassGuard();
          close();
          return;
        case 'alreadyApplied':
          setPhase({
            kind: 'notice',
            message: ALREADY_APPLIED_MESSAGE + (outcome.refreshed ? '' : NOT_RELOADED_NOTE),
          });
          return;
        case 'stale':
          setPhase({
            kind: 'stale',
            message: STALE_MESSAGES[outcome.reason] + (outcome.refreshed ? '' : NOT_RELOADED_NOTE),
          });
          return;
        case 'limit':
          backToReview(LIMIT_MESSAGE);
          return;
        case 'uncertain':
          setPhase({ kind: 'uncertain', attempt });
          return;
        case 'unavailable':
          setGone(true);
          return;
        case 'ignored':
          // A retry may follow a request the server did commit: stay locked.
          if (retry) {
            setPhase({ kind: 'uncertain', attempt });
            return;
          }
          backToReview('Another change to the itinerary is being saved. Try again in a moment.');
          return;
        case 'failed': {
          const error = outcome.error;
          // The session layer deals with these.
          if (
            error instanceof ApiError &&
            (error.kind === 'session_expired' || error.kind === 'session_changed')
          ) {
            return;
          }
          if (retry) {
            setPhase({ kind: 'uncertain', attempt });
            return;
          }
          backToReview(`${FAILED_MESSAGE} ${describeError(error)}`);
          return;
        }
      }
    } finally {
      sendingNow.current = false;
      setSending(false);
    }
  }

  /** Back to the choice of the same suggestions, with what went wrong. Nothing was added. */
  function backToReview(problem: string) {
    setPhase(answer ? { kind: 'review', problem } : { kind: 'setup', problem });
  }

  /** A new confirmation: a new key. The same one is only ever sent again by "Try again". */
  function add() {
    if (!answer?.proposal || sendingNow.current || kept.size === 0) return;
    const ids = allIds(answer).filter((id) => kept.has(id));
    void apply({
      count: ids.length,
      input: {
        proposalToken: answer.proposal.token,
        suggestionIds: ids,
        idempotencyKey: newClientKey(),
      },
    });
  }

  const sheet = (body: ReactNode, footer?: ReactNode) => (
    <ModalSheet
      title="Suggest activities"
      subtitle={
        trip ? `${trip.destinationCity}, ${countryName(trip.destinationCountry)}` : undefined
      }
      onClose={() => void guard.requestClose(close)}
      closeDisabled={sending}
      dismissOnBackdrop={false}
      footer={footer}
      compactFooter
    >
      <View style={styles.body}>{body}</View>
    </ModalSheet>
  );
  const closeButton = (label = 'Close') => (
    <Button
      label={label}
      variant="secondary"
      onPress={() => void guard.requestClose(close)}
      inactive={sending}
    />
  );

  if (lost) {
    return sheet(
      <EmptyState
        title="Trip not found"
        description={TRIP_UNAVAILABLE_MESSAGE}
        action={<Button label="Back to My Trips" onPress={close} />}
      />,
    );
  }
  if (!trip) {
    return sheet(
      tripResult.error ? (
        <LoadError
          title="Could not load this trip"
          description="Check your connection and try again."
          onRetry={tripResult.refetch}
        />
      ) : (
        <EmptyState loading title="Loading trip" />
      ),
      closeButton(),
    );
  }
  if (days.length === 0) {
    return sheet(<Text color="muted">This trip has no days to suggest for.</Text>, closeButton());
  }

  const waiting =
    secondsLeft > 0 ? (
      <Banner
        tone="warning"
        message={`Suggestions are paused for now. You can try again in ${formatWait(secondsLeft)}.`}
        announce
      />
    ) : null;
  const askButton = (label: string) => (
    <Button
      label={secondsLeft > 0 ? `Try again in ${formatWait(secondsLeft)}` : label}
      onPress={() => void generate()}
      disabled={!valid}
      inactive={secondsLeft > 0}
    />
  );

  const missingNote = answer ? missingInterestsNote(answer.interestsWithoutCandidates) : null;

  switch (phase.kind) {
    case 'setup':
      return sheet(
        <View style={styles.body} onLayout={(e) => setSetupHeight(e.nativeEvent.layout.height)}>
          <SuggestionSetup
            days={days}
            dates={chosenDates}
            pace={pace}
            interests={interests}
            disabled={false}
            onDates={setDates}
            onPace={setPace}
            onInterests={setInterests}
          />
          {phase.problem ? <Banner tone="error" message={phase.problem} /> : null}
          {waiting}
        </View>,
        <FormActions primary={askButton('Find suggestions')} cancel={closeButton('Cancel')} />,
      );
    case 'generating':
      return sheet(
        // One loading state, in the middle of the room the choices took, so that the dialog keeps its size.
        <View style={[styles.loadingFrame, { minHeight: setupHeight }]}>
          <EmptyState loading title="Finding places" description="This can take a few seconds." />
        </View>,
        <FormActions
          primary={<Button label="Find suggestions" inactive onPress={() => undefined} />}
          cancel={
            <Button
              label="Cancel"
              variant="secondary"
              onPress={() => {
                request.current?.abort();
                setPhase({ kind: 'setup' });
              }}
            />
          }
        />,
      );
    case 'empty':
      return sheet(
        <>
          <EmptyState
            title="No suggestions for these choices"
            description="Try other days or interests. Nothing was added."
          />
          {missingNote ? (
            <Text variant="caption" color="muted">
              {missingNote}
            </Text>
          ) : null}
        </>,
        <FormActions
          primary={<Button label="Change choices" onPress={() => setPhase({ kind: 'setup' })} />}
          cancel={closeButton()}
        />,
      );
    case 'stale':
      return sheet(
        <>
          <View ref={heading} tabIndex={-1}>
            <Banner tone="warning" message={phase.message} announce />
          </View>
          {waiting}
        </>,
        <FormActions primary={askButton('Suggest again')} cancel={closeButton()} />,
      );
    case 'notice':
      return sheet(
        <View ref={heading} tabIndex={-1}>
          <Banner tone="info" message={phase.message} announce />
        </View>,
        closeButton(),
      );
    case 'applied':
      return sheet(<Text>Activities added.</Text>, closeButton());
    case 'uncertain':
      return sheet(
        <View ref={heading} tabIndex={-1} style={styles.body}>
          <Banner tone="warning" message={UNCERTAIN_MESSAGE} announce />
          <Text color="muted">{`${countLabel(phase.attempt.count, 'activity', 'activities')} chosen.`}</Text>
        </View>,
        <FormActions
          primary={
            <Button
              label="Try again"
              accessibilityLabel="Try adding the activities again"
              loading={sending}
              onPress={() => void apply(phase.attempt, true)}
            />
          }
          cancel={closeButton()}
        />,
      );
    case 'review': {
      const { problem } = phase;
      if (!answer) return sheet(<Text color="muted">Nothing to review.</Text>, closeButton());
      return sheet(
        <>
          {problem ? <Banner tone="error" message={problem} announce /> : null}
          <SuggestionReview
            answer={answer}
            tripDays={days}
            selected={kept}
            locked={sending}
            headingRef={heading}
            onToggle={(id) =>
              setKept((now) => {
                const next = new Set(now);
                if (!next.delete(id)) next.add(id);
                return next;
              })
            }
            onAll={(ids) => setKept(new Set(ids))}
          />
        </>,
        <FormActions
          primary={
            <Button
              label={addLabel(kept.size)}
              loading={sending}
              disabled={kept.size === 0}
              onPress={add}
            />
          }
          cancel={closeButton('Discard')}
        />,
      );
    }
  }
}

const styles = StyleSheet.create({
  body: { gap: spacing.md },
  loadingFrame: { justifyContent: 'center' },
});
