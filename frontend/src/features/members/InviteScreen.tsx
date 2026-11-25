import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ApiError } from '@/api/client';
import type { InviteeInput } from '@/api/collaboration';
import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { ModalSheet } from '@/components/ModalSheet';
import { useLockTabBar } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAuth } from '@/features/auth/AuthProvider';
import { normalizeEmail, validateEmail } from '@/features/auth/validation';
import { isTripOwner } from '@/features/trips/mapTrip';
import { useDiscardGuard } from '@/features/trips/useDiscardGuard';
import { useTrip } from '@/features/trips/useTrip';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import { inviteHref } from './hrefs';
import {
  describeInvitationError,
  EMPTY_INVITE_USERNAME_MESSAGE,
  INVITE_CHECKING_MESSAGE,
  INVITE_CREATED_MESSAGE,
  INVITE_DISCARD_DESCRIPTION,
  INVITE_DISCARD_TITLE,
  INVITE_HELP_TEXT,
  INVITE_NOT_CREATED_MESSAGE,
  INVITE_UNCERTAIN_MESSAGE,
  INVITE_USERNAME_HELP_TEXT,
  isForbidden,
  isInviteeFieldError,
  isUserNotFound,
  OWNER_ONLY_TITLE,
  PERMISSION_CHANGED_MESSAGE,
  type InviteBy,
} from './messages';
import { useCreateInvitation, type Reconciliation } from './useInvitationWrites';

/** The trip itself is gone (a 404 about the username is not that). */
const isTripGone = (error: unknown) =>
  error instanceof ApiError &&
  error.kind === 'http' &&
  error.status === 404 &&
  !isUserNotFound(error);

/** Chosen explicitly, never guessed from the text. */
const MODES: { value: InviteBy; label: string }[] = [
  { value: 'email', label: 'Email' },
  { value: 'username', label: 'Username' },
];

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
  const { create, reconcile, markStale } = useCreateInvitation(id);
  const guard = useDiscardGuard(DISCARD, { returnTo: inviteHref(id) });
  const { setSaving, setDirty } = guard;
  const [mode, setMode] = useState<InviteBy>('email');
  // One value per mode: switching never loses typing, and only the active one is ever submitted.
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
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
    setDirty(email.trim().length > 0 || username.trim().length > 0);
  }, [email, username, setDirty]);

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

  /** What the active mode would submit. The server normalizes and validates it. */
  function invitee(): InviteeInput {
    return mode === 'email' ? { email: normalizeEmail(email) } : { username: username.trim() };
  }

  function choose(next: InviteBy) {
    if (next === mode || phase !== 'idle' || submitting.current) return;
    setMode(next);
    // Errors belong to what was submitted in the other mode.
    setFieldError(null);
    setNotice(null);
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
    const problem =
      mode === 'email'
        ? validateEmail(email)
        : username.trim().replace(/^@/, '')
          ? null
          : EMPTY_INVITE_USERNAME_MESSAGE;
    if (problem) {
      setFieldError(problem);
      return;
    }
    submitting.current = true;
    const sent = invitee();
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
          const message = describeInvitationError(outcome.error, 'create', mode);
          if (isForbidden(outcome.error)) setRefused('role');
          else if (isTripGone(outcome.error)) setRefused('gone');
          else if (isInviteeFieldError(outcome.error)) setFieldError(message);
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
      subtitle="Invite someone to this trip by email or username."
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
          <Button label="Check again" variant="secondary" onPress={() => void check(invitee())} />
        ) : null}
        <View role="tablist" aria-label="Invite by" style={styles.modes}>
          {MODES.map(({ value, label }) => {
            const selected = value === mode;
            return (
              <Pressable
                key={value}
                role="tab"
                accessibilityRole="tab"
                accessibilityState={{ selected, disabled: phase !== 'idle' }}
                aria-selected={selected}
                aria-disabled={phase !== 'idle'}
                disabled={phase !== 'idle'}
                onPress={() => choose(value)}
                style={[styles.chip, selected && styles.chipSelected]}
              >
                <Text variant="label" color={selected ? 'onPrimary' : 'primary'}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {mode === 'email' ? (
          <TextField
            key="email"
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
        ) : (
          // Someone else's username: no autofill, no suggestions, and nothing is looked up while typing.
          <TextField
            key="username"
            label="Username"
            placeholder="@username"
            value={username}
            onChangeText={(text) => {
              setUsername(text);
              setFieldError(null);
            }}
            error={fieldError}
            hint={INVITE_USERNAME_HELP_TEXT}
            editable={phase === 'idle'}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect={false}
            spellCheck={false}
            textContentType="none"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
        )}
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
  modes: { flexDirection: 'row', gap: spacing.sm },
  chip: {
    minHeight: MIN_TOUCH,
    minWidth: 96,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  chipSelected: { backgroundColor: colors.primary },
  actions: { gap: spacing.md, alignSelf: 'stretch' },
});
