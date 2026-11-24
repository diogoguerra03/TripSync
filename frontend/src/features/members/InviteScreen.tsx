import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ApiError } from '@/api/client';
import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { ModalSheet } from '@/components/ModalSheet';
import { useLockTabBar } from '@/components/tabBarLock';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { normalizeEmail, validateEmail } from '@/features/auth/validation';
import { isTripOwner } from '@/features/trips/mapTrip';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { useTrip } from '@/features/trips/useTrip';
import { spacing } from '@/theme';

import { inviteHref } from './hrefs';
import {
  describeInvitationError,
  INVITE_CHECKING_MESSAGE,
  INVITE_CREATED_MESSAGE,
  INVITE_DISCARD_DESCRIPTION,
  INVITE_DISCARD_TITLE,
  INVITE_HELP_TEXT,
  INVITE_NOT_CREATED_MESSAGE,
  INVITE_UNCERTAIN_MESSAGE,
  isEmailFieldError,
  isForbidden,
  OWNER_ONLY_TITLE,
  PERMISSION_CHANGED_MESSAGE,
} from './messages';
import { useCreateInvitation, type Reconciliation } from './useInvitationWrites';

const isNotFound = (error: unknown) =>
  error instanceof ApiError && error.kind === 'http' && error.status === 404;

const DISCARD = {
  title: INVITE_DISCARD_TITLE,
  description: INVITE_DISCARD_DESCRIPTION,
};

const detailsHref = (id: string) => `/trips/${encodeURIComponent(id)}` as const;

/** Back to the trip, or to its page when the dialog was opened directly (reload, deep link). */
function backToDetails(id: string) {
  if (router.canGoBack()) router.back();
  else router.replace(detailsHref(id));
}

/**
 * `idle`: the form can be submitted. `sending`: the POST runs. `checking`: it ended without a
 * usable answer and the open list is being read to find out. `unconfirmed`: that read failed too:
 * only "Check again" is offered (never a second POST while the first one is unaccounted for).
 */
type Phase = 'idle' | 'sending' | 'checking' | 'unconfirmed';

function InviteForm({ id }: { id: string }) {
  const toast = useToast();
  const userId = useAuth().user?.id ?? null;
  const { create, reconcile, markStale } = useCreateInvitation(id);
  const guard = useDiscardGuard(DISCARD, { returnTo: inviteHref(id) });
  const { setSaving, setDirty } = guard;
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [refused, setRefused] = useState<'role' | 'gone' | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  const currentUser = useRef(userId);
  useEffect(() => {
    currentUser.current = userId;
  }, [userId]);
  const phaseRef = useRef<Phase>('idle');
  const markStaleRef = useRef(markStale);
  useEffect(() => {
    markStaleRef.current = markStale;
  }, [markStale]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Left while the outcome of a create is still unknown: the lists on screen cannot be trusted.
      if (phaseRef.current === 'unconfirmed') markStaleRef.current();
    };
  }, []);
  useEffect(() => {
    phaseRef.current = phase;
  });
  useEffect(() => {
    setDirty(email.trim().length > 0);
  }, [email, setDirty]);

  const busy = phase === 'sending' || phase === 'checking';
  useEffect(() => {
    setSaving(busy);
  }, [busy, setSaving]);

  function finish() {
    guard.bypassGuard();
    // Normally this dialog is the screen being looked at; if not, it is still taken off the stack.
    if (guard.navigation.isFocused()) backToDetails(id);
    else if (guard.navigation.canGoBack()) guard.navigation.goBack();
    try {
      toast.success(INVITE_CREATED_MESSAGE, { id: `invite-created:${id}` });
    } catch {
      // A toast is a courtesy.
    }
  }

  /**
   * The answer to a request came back for a screen that is gone (nothing to update) or for another
   * user than the one it was sent for (this screen stays: it must not be left "sending").
   */
  function superseded(startedFor: string | null): boolean {
    if (!mounted.current) return true;
    if (currentUser.current !== startedFor) {
      setPhase('idle');
      setNotice(null);
      return true;
    }
    return false;
  }

  async function check(sent: string, startedFor: string | null) {
    setPhase('checking');
    setNotice(null);
    const found: Reconciliation = await reconcile(sent);
    if (superseded(startedFor)) return;
    if (found === 'found') {
      finish();
    } else if (found === 'absent') {
      setPhase('idle');
      setNotice(INVITE_NOT_CREATED_MESSAGE);
    } else {
      setPhase('unconfirmed');
      setNotice(INVITE_UNCERTAIN_MESSAGE);
    }
  }

  async function submit() {
    if (submitting.current || phase !== 'idle') return;
    const problem = validateEmail(email);
    if (problem) {
      setFieldError(problem);
      return;
    }
    submitting.current = true;
    const sent = normalizeEmail(email);
    const startedFor = userId;
    setFieldError(null);
    setNotice(null);
    setPhase('sending');
    try {
      const outcome = await create(sent);
      if (superseded(startedFor)) return;
      switch (outcome.kind) {
        case 'created':
          finish();
          return;
        case 'uncertain':
          await check(sent, startedFor);
          return;
        case 'failed': {
          setPhase('idle');
          const message = describeInvitationError(outcome.error, 'create');
          if (isForbidden(outcome.error)) setRefused('role');
          else if (isNotFound(outcome.error)) setRefused('gone');
          else if (isEmailFieldError(outcome.error)) setFieldError(message);
          else setNotice(message);
          return;
        }
        case 'ignored':
          return;
      }
    } finally {
      submitting.current = false;
    }
  }

  const close = () => void guard.requestClose(() => backToDetails(id));

  if (refused) {
    return (
      <ModalSheet title="Invite" onClose={close}>
        <EmptyState
          title={refused === 'role' ? OWNER_ONLY_TITLE : 'Trip not found'}
          description={refused === 'role' ? PERMISSION_CHANGED_MESSAGE : TRIP_UNAVAILABLE_MESSAGE}
          action={
            <Button
              label={refused === 'role' ? 'Close' : 'Back to My Trips'}
              onPress={refused === 'role' ? close : () => router.navigate('/')}
            />
          }
        />
      </ModalSheet>
    );
  }

  return (
    <ModalSheet
      title="Invite"
      subtitle="Invite someone to this trip by email."
      onClose={close}
      closeDisabled={busy}
      footer={
        <View style={styles.footer}>
          <Button
            label="Create invitation"
            onPress={() => void submit()}
            loading={phase === 'sending'}
            disabled={phase !== 'idle'}
          />
          <Button label="Cancel" variant="secondary" onPress={close} disabled={busy} />
        </View>
      }
    >
      <View style={styles.stack}>
        {phase === 'checking' ? <Banner tone="info" message={INVITE_CHECKING_MESSAGE} /> : null}
        {notice ? <Banner tone="error" message={notice} /> : null}
        {phase === 'unconfirmed' ? (
          <Button
            label="Check again"
            variant="secondary"
            onPress={() => void check(normalizeEmail(email), userId)}
          />
        ) : null}
        <TextField
          label="Email address"
          value={email}
          onChangeText={(text) => {
            setEmail(text);
            setFieldError(null);
          }}
          error={fieldError}
          hint={INVITE_HELP_TEXT}
          editable={phase === 'idle'}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          textContentType="emailAddress"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
      </View>
    </ModalSheet>
  );
}

/**
 * The Invite dialog, shown over the trip's details (a transparent modal in the trip's own stack,
 * like Edit trip; the tab bar is locked while it is open). It reads the trip first and only offers
 * the form to its owner (cosmetic: the server decides).
 */
export function InviteScreen() {
  useLockTabBar();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  return <InviteLoader key={id} id={id} />;
}

function InviteLoader({ id }: { id: string }) {
  const focused = useIsFocused();
  const userId = useAuth().user?.id ?? null;
  const result = useTrip(id, { enabled: focused });
  const [shown, setShown] = useState(result.trip);
  if (!shown && result.trip) setShown(result.trip);
  const trip = result.unavailable ? undefined : (result.trip ?? shown);
  const closeToDetails = () => backToDetails(id);

  if (trip && isTripOwner(trip, userId)) return <InviteForm id={id} />;

  let content;
  if (trip) {
    content = (
      <EmptyState
        title={OWNER_ONLY_TITLE}
        description={PERMISSION_CHANGED_MESSAGE}
        action={<Button label="Close" onPress={closeToDetails} />}
      />
    );
  } else if (result.unavailable) {
    content = (
      <EmptyState
        title="Trip not found"
        description={TRIP_UNAVAILABLE_MESSAGE}
        action={<Button label="Back to My Trips" onPress={() => router.navigate('/')} />}
      />
    );
  } else if (result.error) {
    content = (
      <EmptyState
        title="Could not load this trip"
        description="Check your connection and try again."
        action={
          <View style={styles.actions}>
            <Button label="Try again" variant="secondary" onPress={result.refetch} />
            <Button label="Close" variant="secondary" onPress={closeToDetails} />
          </View>
        }
      />
    );
  } else {
    content = <EmptyState loading title="Loading trip" />;
  }
  return (
    <ModalSheet
      title="Invite"
      onClose={result.unavailable ? () => router.navigate('/') : closeToDetails}
    >
      {content}
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  footer: { gap: spacing.sm },
  actions: { gap: spacing.md, alignSelf: 'stretch' },
});
