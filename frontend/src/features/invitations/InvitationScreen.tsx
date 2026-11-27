import { useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ApiError } from '@/api/client';
import { isUuid, type InviteeInvitationDto } from '@/api/invitations';
import { Badge } from '@/components/Badge';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { useSessionKey } from '@/components/feedback/useSessionKey';
import { ModalSheet } from '@/components/ModalSheet';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { INVITATION_STATUS_LABEL } from '@/features/members/invitationStatus';
import { countryName } from '@/features/trips/countries';
import { formatDateRange, formatInstant } from '@/features/trips/format';
import { spacing } from '@/theme';

import { tripHref } from './hrefs';
import { refreshLists } from './invitationCache';
import {
  ACCEPT_ACCESSIBILITY_LABEL,
  ACCEPT_LABEL,
  ACCEPT_UNCONFIRMED_MESSAGE,
  ACCEPTED_TOAST_TITLE,
  ACCEPTED_VIEW_MESSAGE,
  acceptedToastDescription,
  CHECK_AGAIN_ACCESSIBILITY_LABEL,
  CHECK_AGAIN_LABEL,
  CHECKING_MESSAGE,
  CLOSE_LABEL,
  DECLINE_ACCESSIBILITY_LABEL,
  DECLINE_CANCEL_LABEL,
  DECLINE_CONFIRM_DESCRIPTION,
  DECLINE_CONFIRM_LABEL,
  DECLINE_CONFIRM_TITLE,
  DECLINE_LABEL,
  DECLINE_UNCONFIRMED_MESSAGE,
  DECLINED_TOAST_TITLE,
  DECLINED_VIEW_MESSAGE,
  describeInviteeError,
  expiredText,
  expiresText,
  EXPIRED_MESSAGE,
  GO_TO_MY_TRIPS_HINT,
  GO_TO_MY_TRIPS_LABEL,
  invitedByText,
  isGone,
  isNotFound,
  JOINED_MESSAGE,
  LOAD_FAILED_TITLE,
  NOT_FOUND_MESSAGE,
  NOT_FOUND_TITLE,
  PENDING_INTRO,
  PREVIEW_LOADING_TITLE,
  PREVIEW_TITLE,
  REVOKED_MESSAGE,
  STILL_PENDING_ACCEPT_MESSAGE,
  STILL_PENDING_DECLINE_MESSAGE,
  TRY_AGAIN_LABEL,
} from './messages';
import { useInvitation } from './useInvitation';
import { useInvitationResponse } from './useInvitationResponse';

/** Close, X or a finished response: one step back, or My Trips when opened directly (reload, link). */
function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

const goToMyTrips = () => router.dismissTo('/');

/** The longest the buttons stay off after a 429, however long the server's `Retry-After` is. */
export const MAX_LOCAL_COOLDOWN_SECONDS = 60;

/**
 * `idle`: the buttons can be pressed. `accepting` / `declining`: the POST runs. `checking`: it
 * ended without a usable answer and the invitation is being read to find out. `unconfirmed`: that
 * read failed too: only "Check again" (a GET, never a second POST) is offered.
 */
type Phase = 'idle' | 'accepting' | 'declining' | 'checking' | 'unconfirmed';
type Response = 'accept' | 'decline';

function NotFoundSheet() {
  return (
    <ModalSheet title={PREVIEW_TITLE} onClose={leave}>
      <EmptyState
        title={NOT_FOUND_TITLE}
        description={NOT_FOUND_MESSAGE}
        action={<Button label={CLOSE_LABEL} onPress={leave} />}
      />
    </ModalSheet>
  );
}

/** What the invitation says, from the fields the server returned (the trip may be absent). */
function Details({
  invitation,
  joined,
  declinedHere,
  notice,
}: {
  invitation: InviteeInvitationDto;
  joined: boolean;
  declinedHere: boolean;
  notice: string | null;
}) {
  const { trip, invitedBy, status } = invitation;
  const expiry = formatInstant(invitation.expiresAt);
  const actionable = status === 'PENDING' && !joined && !declinedHere;
  const terminalMessage =
    status === 'ACCEPTED'
      ? joined
        ? null
        : ACCEPTED_VIEW_MESSAGE
      : status === 'DECLINED' || declinedHere
        ? DECLINED_VIEW_MESSAGE
        : status === 'EXPIRED'
          ? EXPIRED_MESSAGE
          : status === 'REVOKED'
            ? REVOKED_MESSAGE
            : null;

  return (
    <View style={styles.stack}>
      <Badge
        label={INVITATION_STATUS_LABEL[joined ? 'ACCEPTED' : declinedHere ? 'DECLINED' : status]}
        tone={actionable ? 'accent' : 'neutral'}
      />
      {trip ? (
        <View style={styles.trip}>
          <Text variant="heading" accessibilityRole="header" aria-level={3}>
            {trip.name}
          </Text>
          <Text color="muted">{`${trip.destinationCity}, ${countryName(trip.destinationCountry)}`}</Text>
          <Text variant="label">{formatDateRange(trip.startDate, trip.endDate)}</Text>
        </View>
      ) : null}
      {invitedBy ? (
        <Text variant="caption" color="muted">
          {invitedByText(invitedBy.displayName)}
        </Text>
      ) : null}
      {expiry && actionable ? (
        <Text variant="caption" color="muted">
          {expiresText(expiry)}
        </Text>
      ) : null}
      {expiry && status === 'EXPIRED' ? (
        <Text variant="caption" color="muted">
          {expiredText(expiry)}
        </Text>
      ) : null}
      {actionable && !notice ? <Text>{PENDING_INTRO}</Text> : null}
      {joined ? <Banner tone="success" message={JOINED_MESSAGE} /> : null}
      {terminalMessage ? <Banner tone="info" message={terminalMessage} /> : null}
      {notice ? <Banner tone="error" message={notice} /> : null}
    </View>
  );
}

function InvitationSheet({ id }: { id: string }) {
  const toast = useToast();
  const { confirm } = useAlert();
  const queryClient = useQueryClient();
  const navigation = useNavigation();
  const userId = useAuth().user?.id ?? null;
  const sessionKey = useSessionKey();
  const focused = useIsFocused();
  const query = useInvitation(id, { enabled: focused });
  const { accept, decline, reconcile, markStale } = useInvitationResponse(id);

  const [phase, setPhase] = useState<Phase>('idle');
  const [pending, setPending] = useState<Response>('accept');
  const [notice, setNotice] = useState<string | null>(null);
  // The server said this invitation can no longer be answered (410), whatever the cache still holds.
  const [gone, setGone] = useState(false);
  // An accept that was settled by reading the invitation: no trip id is known, so no trip is opened.
  const [joined, setJoined] = useState(false);
  // A decline that was confirmed while the sheet was not focused (so it did not leave): the cached
  // invitation still says PENDING, which must not bring the actions back.
  const [declinedHere, setDeclinedHere] = useState(false);
  // The server asked to wait (429): only a hint to keep the buttons off for that long.
  const [cooling, setCooling] = useState(false);
  // A read-back found the invitation still PENDING: "Check again" is offered next to the actions.
  const [stillPending, setStillPending] = useState(false);

  const acting = useRef(false);
  const mounted = useRef(true);
  const coolTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const current = useRef({ userId, sessionKey });
  useEffect(() => {
    current.current = { userId, sessionKey };
  }, [userId, sessionKey]);
  // A definite outcome (200 / 204, or a read-back that showed ACCEPTED / DECLINED) was confirmed:
  // its own cache edits are done, so leaving needs no "unknown outcome" safety net.
  const settled = useRef(false);
  const phaseRef = useRef<Phase>('idle');
  useEffect(() => {
    phaseRef.current = phase;
  });
  const markStaleRef = useRef(markStale);
  useEffect(() => {
    markStaleRef.current = markStale;
  }, [markStale]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(coolTimer.current);
      // Second safety net (an uncertain outcome is already marked by the hook): left while a
      // response is running or being checked, what is on screen cannot be trusted. Not after a
      // confirmed outcome: the hook's callbacks already updated exactly what changed.
      if (!settled.current && phaseRef.current !== 'idle') markStaleRef.current();
    };
  }, []);

  // Another account signed in while this was open: nothing of the previous one's state stays.
  const [ownerKey, setOwnerKey] = useState(sessionKey);
  if (ownerKey !== sessionKey) {
    setOwnerKey(sessionKey);
    setPhase('idle');
    setNotice(null);
    setGone(false);
    setJoined(false);
    setDeclinedHere(false);
    setCooling(false);
    setStillPending(false);
  }

  type Started = { userId: string | null; sessionKey: string };
  const sameSession = (s: Started) =>
    current.current.userId === s.userId && current.current.sessionKey === s.sessionKey;

  /** The answer came back for a screen that is gone, or for another account than the one it was sent for. */
  function superseded(startedFor: Started): boolean {
    if (!mounted.current) return true;
    if (!sameSession(startedFor)) {
      setPhase('idle');
      setNotice(null);
      return true;
    }
    return false;
  }

  function fail(error: unknown, action: Response) {
    setPhase('idle');
    setNotice(describeInviteeError(error, action));
    if (isGone(error)) setGone(true);
    if (error instanceof ApiError && error.status === 429 && error.retryAfterSeconds) {
      const seconds = Math.min(error.retryAfterSeconds, MAX_LOCAL_COOLDOWN_SECONDS);
      setCooling(true);
      clearTimeout(coolTimer.current);
      coolTimer.current = setTimeout(() => setCooling(false), seconds * 1000);
    }
  }

  function declined() {
    settled.current = true;
    try {
      toast.success(DECLINED_TOAST_TITLE, { id: `invitation-declined:${id}` });
    } catch {
      // A toast is a courtesy.
    }
    if (mounted.current && navigation.isFocused()) leave();
    else if (mounted.current) {
      setPhase('idle');
      setDeclinedHere(true);
    }
  }

  /** One GET of the invitation, then the answer to "did it go through?". Never a POST. */
  async function check(action: Response, startedFor: Started) {
    settled.current = false;
    setPending(action);
    setPhase('checking');
    setNotice(null);
    setStillPending(false);
    const result = await reconcile();
    if (superseded(startedFor)) return;
    if (result.kind === 'unknown') {
      // A 404 is shown by the screen itself (the invitation is not available to this account).
      if (isNotFound(result.error)) {
        setPhase('idle');
        return;
      }
      setPhase('unconfirmed');
      setNotice(action === 'accept' ? ACCEPT_UNCONFIRMED_MESSAGE : DECLINE_UNCONFIRMED_MESSAGE);
      return;
    }
    const { status } = result;
    if (status === 'DECLINED' && action === 'decline') {
      declined();
      return;
    }
    setPhase('idle');
    if (status === 'ACCEPTED' && action === 'accept') {
      settled.current = true;
      setJoined(true);
    } else if (status === 'PENDING') {
      setStillPending(true);
      setNotice(action === 'accept' ? STILL_PENDING_ACCEPT_MESSAGE : STILL_PENDING_DECLINE_MESSAGE);
    }
  }

  async function onAccept() {
    if (acting.current || phase !== 'idle' || cooling) return;
    acting.current = true;
    const startedFor = { userId, sessionKey };
    try {
      settled.current = false;
      setNotice(null);
      setStillPending(false);
      setPhase('accepting');
      const outcome = await accept();
      // Another account is signed in now: nothing is shown or navigated for it.
      if (!sameSession(startedFor)) {
        if (mounted.current) {
          setPhase('idle');
          setNotice(null);
        }
        return;
      }
      switch (outcome.kind) {
        case 'accepted':
          settled.current = true;
          try {
            toast.success(ACCEPTED_TOAST_TITLE, {
              description: acceptedToastDescription(outcome.role),
              id: `invitation-accepted:${id}`,
            });
          } catch {
            // A toast is a courtesy.
          }
          if (!mounted.current) return;
          if (navigation.isFocused()) {
            router.dismissTo(tripHref(outcome.tripId));
          } else {
            setPhase('idle');
            setJoined(true);
          }
          return;
        case 'uncertain':
          if (!superseded(startedFor)) await check('accept', startedFor);
          return;
        case 'failed':
          if (!superseded(startedFor)) fail(outcome.error, 'accept');
          return;
        case 'ignored':
          if (mounted.current) setPhase('idle');
          return;
      }
    } finally {
      acting.current = false;
    }
  }

  async function onDecline() {
    if (acting.current || phase !== 'idle' || cooling) return;
    acting.current = true;
    const startedFor = { userId, sessionKey };
    try {
      const confirmed = await confirm({
        variant: 'danger',
        title: DECLINE_CONFIRM_TITLE,
        description: DECLINE_CONFIRM_DESCRIPTION,
        confirmLabel: DECLINE_CONFIRM_LABEL,
        cancelLabel: DECLINE_CANCEL_LABEL,
      });
      if (!confirmed || !mounted.current || !sameSession(startedFor)) return;
      settled.current = false;
      setNotice(null);
      setStillPending(false);
      setPhase('declining');
      const outcome = await decline();
      if (!sameSession(startedFor)) {
        if (mounted.current) {
          setPhase('idle');
          setNotice(null);
        }
        return;
      }
      switch (outcome.kind) {
        case 'declined':
          declined();
          return;
        case 'uncertain':
          if (!superseded(startedFor)) await check('decline', startedFor);
          return;
        case 'failed':
          if (!superseded(startedFor)) fail(outcome.error, 'decline');
          return;
        case 'ignored':
          if (mounted.current) setPhase('idle');
          return;
      }
    } finally {
      acting.current = false;
    }
  }

  async function onCheckAgain() {
    if (acting.current || (phase !== 'unconfirmed' && !(phase === 'idle' && stillPending))) return;
    acting.current = true;
    try {
      await check(pending, { userId, sessionKey });
    } finally {
      acting.current = false;
    }
  }

  function onGoToMyTrips() {
    if (userId !== null) refreshLists(queryClient, userId);
    goToMyTrips();
  }

  const busy = phase === 'accepting' || phase === 'declining' || phase === 'checking';
  const invitation = query.data;
  const notFound = query.isError && isNotFound(query.error);

  if (notFound) return <NotFoundSheet />;

  if (!invitation) {
    return (
      <ModalSheet title={PREVIEW_TITLE} onClose={leave}>
        {query.isError ? (
          <EmptyState
            title={LOAD_FAILED_TITLE}
            description={describeInviteeError(query.error, 'load')}
            action={
              <View style={styles.actions}>
                <Button
                  label={TRY_AGAIN_LABEL}
                  variant="secondary"
                  onPress={() => void query.refetch()}
                />
                <Button label={CLOSE_LABEL} variant="secondary" onPress={leave} />
              </View>
            }
          />
        ) : (
          <EmptyState loading title={PREVIEW_LOADING_TITLE} />
        )}
      </ModalSheet>
    );
  }

  const { status } = invitation;
  const canRespond = status === 'PENDING' && !gone && !joined && !declinedHere;
  const showNotice = status === 'PENDING' || joined ? notice : null;
  let footer;
  if (canRespond && phase === 'unconfirmed') {
    footer = (
      <Button
        label={CHECK_AGAIN_LABEL}
        accessibilityLabel={CHECK_AGAIN_ACCESSIBILITY_LABEL}
        variant="secondary"
        onPress={() => void onCheckAgain()}
      />
    );
  } else if (canRespond) {
    footer = (
      <View style={styles.footer}>
        {stillPending ? (
          <Button
            label={CHECK_AGAIN_LABEL}
            accessibilityLabel={CHECK_AGAIN_ACCESSIBILITY_LABEL}
            variant="secondary"
            onPress={() => void onCheckAgain()}
            disabled={phase !== 'idle' || cooling}
          />
        ) : null}
        <Button
          label={ACCEPT_LABEL}
          accessibilityLabel={ACCEPT_ACCESSIBILITY_LABEL}
          onPress={() => void onAccept()}
          loading={phase === 'accepting'}
          disabled={phase !== 'idle' || cooling}
        />
        <Button
          label={DECLINE_LABEL}
          accessibilityLabel={DECLINE_ACCESSIBILITY_LABEL}
          variant="secondary"
          onPress={() => void onDecline()}
          loading={phase === 'declining'}
          disabled={phase !== 'idle' || cooling}
        />
      </View>
    );
  } else if (status === 'ACCEPTED' || joined) {
    footer = (
      <Button
        label={GO_TO_MY_TRIPS_LABEL}
        accessibilityHint={GO_TO_MY_TRIPS_HINT}
        onPress={onGoToMyTrips}
      />
    );
  } else if (declinedHere) {
    footer = <Button label={CLOSE_LABEL} variant="secondary" onPress={leave} />;
  }

  return (
    <ModalSheet title={PREVIEW_TITLE} onClose={leave} closeDisabled={busy} footer={footer}>
      <View style={styles.stack}>
        {phase === 'checking' ? <Banner tone="info" message={CHECKING_MESSAGE} /> : null}
        <Details
          invitation={invitation}
          joined={joined}
          declinedHere={declinedHere}
          notice={showNotice}
        />
      </View>
    </ModalSheet>
  );
}

/**
 * The invitation dialog, shown over My Trips (a transparent modal at the root, like New trip). The
 * id comes from the route and is checked before anything is requested: a malformed one (a broken
 * link) is "not found" without a request. Everything shown comes from the server's answer, and
 * the buttons exist only for the status PENDING (cosmetic: the server decides every response).
 */
export function InvitationScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  if (!isUuid(id)) return <NotFoundSheet />;
  return <InvitationSheet key={id} id={id} />;
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  trip: { gap: spacing.xs },
  footer: { gap: spacing.sm },
  actions: { gap: spacing.md, alignSelf: 'stretch' },
});
