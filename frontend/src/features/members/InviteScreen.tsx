import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { useFocusWhenEditable } from '@/components/useFocusWhenEditable';
import { ApiError } from '@/api/client';
import type { InviteeInput } from '@/api/collaboration';
import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FormActions } from '@/components/FormActions';
import { LoadError } from '@/components/LoadError';
import { useToast } from '@/components/feedback';
import { ModalSheet } from '@/components/ModalSheet';
import { useLockTabBar } from '@/components/tabBarLock';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { isTripOwner } from '@/features/trips/mapTrip';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { useTrip } from '@/features/trips/useTrip';
import { spacing, useLayout } from '@/theme';

import { classifyInvitee } from './classifyInvitee';
import { inviteHref } from './hrefs';
import {
  describeInvitationError,
  INVITE_CHECKING_MESSAGE,
  inviteCreatedMessage,
  INVITE_DISCARD_DESCRIPTION,
  INVITE_DISCARD_TITLE,
  INVITE_NOT_CREATED_MESSAGE,
  INVITE_UNCERTAIN_MESSAGE,
  INVITEE_HINT,
  INVALID_INVITEE_MESSAGE,
  isForbidden,
  isInviteeFieldError,
  isUserNotFound,
  OWNER_ONLY_TITLE,
  PERMISSION_CHANGED_MESSAGE,
} from './messages';
import { useCreateInvitation, type Reconciliation } from './useInvitationWrites';

/** The trip itself is gone (a 404 about the username is not that). */
const isTripGone = (error: unknown) =>
  error instanceof ApiError &&
  error.kind === 'http' &&
  error.status === 404 &&
  !isUserNotFound(error);

const DISCARD = {
  title: INVITE_DISCARD_TITLE,
  description: INVITE_DISCARD_DESCRIPTION,
};

const membersHref = (id: string) => `/trips/${encodeURIComponent(id)}?section=members` as const;

/**
 * Back to the trip's Members section, where inviting is done. Also when the dialog was opened
 * directly (reload, deep link): the page below it then names no section yet.
 */
function backToDetails(id: string) {
  router.dismissTo(membersHref(id));
}

/**
 * `idle`: the form can be submitted. `sending`: the POST runs. `checking`: it ended without a
 * usable answer and the open list is being read to find out. `unconfirmed`: that read failed too:
 * only "Check again" is offered (never a second POST while the first one is unaccounted for).
 */
type Phase = 'idle' | 'sending' | 'checking' | 'unconfirmed';

function InviteForm({ id }: { id: string }) {
  const input = useRef<TextInputInstance>(null);
  const { isWide } = useLayout();
  const toast = useToast();
  const { create, reconcile, markStale } = useCreateInvitation(id);
  const guard = useDiscardGuard(DISCARD, { returnTo: inviteHref(id) });
  const { setSaving, setDirty } = guard;
  // An email or a username: which one is decided when it is submitted, never while typing.
  const [value, setValue] = useState('');
  /** What the last POST was for, so that "Check again" looks for exactly that. */
  const submitted = useRef<InviteeInput | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const focusField = useFocusWhenEditable(phase === 'idle');
  const [refused, setRefused] = useState<'role' | 'gone' | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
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
    setDirty(value.trim().length > 0);
  }, [value, setDirty]);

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
      const by = submitted.current?.username !== undefined ? 'username' : 'email';
      toast.success(inviteCreatedMessage(by), { id: `invite-created:${id}` });
    } catch {
      // A toast is a courtesy.
    }
  }

  // After each await: a form that is gone (closed, or replaced because the account changed, see the
  // key in InviteScreen) has nothing to update and must not navigate or toast.
  async function check(sent: InviteeInput) {
    setPhase('checking');
    setNotice(null);
    const found: Reconciliation = await reconcile(sent);
    if (!mounted.current) return;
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
    const sent = classifyInvitee(value);
    if (!sent) {
      input.current?.focus();
      setFieldError(INVALID_INVITEE_MESSAGE);
      setNotice(null); // a banner about the previous submit would contradict it
      return;
    }
    submitting.current = true;
    submitted.current = sent;
    setFieldError(null);
    setNotice(null);
    setPhase('sending');
    try {
      const outcome = await create(sent);
      if (!mounted.current) return;
      switch (outcome.kind) {
        case 'created':
          finish();
          return;
        case 'uncertain':
          await check(sent);
          return;
        case 'failed': {
          setPhase('idle');
          const by = sent.username !== undefined ? 'username' : 'email';
          const message = describeInvitationError(outcome.error, 'create', by);
          if (isForbidden(outcome.error)) setRefused('role');
          else if (isTripGone(outcome.error)) setRefused('gone');
          else if (isInviteeFieldError(outcome.error)) {
            setFieldError(message);
            focusField(input.current);
          } else setNotice(message);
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
      subtitle="Invite someone to this trip by email or username."
      onClose={close}
      closeDisabled={busy}
      footer={
        <FormActions
          stacked={!isWide}
          primary={
            <Button
              label="Create invitation"
              onPress={() => void submit()}
              loading={phase === 'sending'}
              disabled={phase !== 'idle'}
            />
          }
          cancel={<Button label="Cancel" variant="secondary" onPress={close} disabled={busy} />}
        />
      }
    >
      <View style={styles.stack}>
        {phase === 'checking' ? <Banner tone="info" message={INVITE_CHECKING_MESSAGE} /> : null}
        {notice ? <Banner tone="error" message={notice} /> : null}
        {phase === 'unconfirmed' ? (
          <Button
            label="Check again"
            variant="secondary"
            onPress={() => {
              if (submitted.current) void check(submitted.current);
            }}
          />
        ) : null}
        {/* No autofill (it would offer the owner's own email), no suggestions, no lookup. */}
        <TextField
          ref={input}
          label="Email or username"
          placeholder="name@example.com or @username"
          value={value}
          onChangeText={(text) => {
            setValue(text);
            setFieldError(null);
          }}
          error={fieldError}
          hint={INVITEE_HINT}
          editable={phase === 'idle'}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          spellCheck={false}
          textContentType="none"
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
  const userId = useAuth().user?.id ?? null;
  // Keyed by account too: nothing typed, refused or pending carries over to another user.
  return <InviteLoader key={`${userId}:${id}`} id={id} />;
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
      <LoadError
        title="Could not load this trip"
        description="Check your connection and try again."
        onRetry={result.refetch}
      >
        <Button label="Close" variant="secondary" onPress={closeToDetails} />
      </LoadError>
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
});
