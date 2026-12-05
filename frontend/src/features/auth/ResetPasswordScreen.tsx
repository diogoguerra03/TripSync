import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, View, type TextInputInstance } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAnnounce } from '@/components/useAnnounce';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';
import { colors } from '@/theme';

import { AuthLayout } from './AuthLayout';
import { useAuth } from './AuthProvider';
import { PasswordChecklist } from './PasswordChecklist';
import {
  currentRecovery,
  endRecovery,
  openRecovery,
  readRecoveryLink,
  RESET_PATH,
  retryOtherSignOut,
  updateRecoveredPassword,
  type OtherSessions,
  type RecoveryLink,
} from './passwordRecovery';
import { useCleanAddress } from './useCleanAddress';
import { useFocusOnShow } from './useFocusOnShow';
import { isPasswordValid, validateNewPassword } from './validation';

export const NO_LINK_MESSAGE =
  'To choose a new password, open the link in your reset email. Request a new one if you need to.';
export const MISMATCH_MESSAGE = 'The passwords do not match.';
export const OTHERS_SIGNED_OUT_MESSAGE =
  'Your sessions have been signed out. A device that is already open may keep access for a short while. Sign in with your new password.';
export const OTHERS_RETRY_MESSAGE = "We couldn't confirm that your other sessions were signed out.";
export const OTHERS_UNCONFIRMED_MESSAGE =
  "We couldn't confirm that your other sessions were signed out. To try again, request a new reset link and choose another password.";

type Step =
  | { kind: 'opening' }
  | { kind: 'form'; email: string }
  | { kind: 'done'; others: OtherSessions }
  /** The link cannot be used; `retry` when it was not spent. */
  | { kind: 'dead'; message: string; retry: boolean };

function firstStep(link: RecoveryLink): Step {
  const open = currentRecovery();
  if (open?.changed) return { kind: 'done', others: 'retry' };
  if (open) return { kind: 'form', email: open.email };
  if (link.kind === 'code') return { kind: 'opening' };
  const message = link.kind === 'failed' ? link.message : NO_LINK_MESSAGE;
  return { kind: 'dead', message, retry: false };
}

let screens = 0;

/** Leaving the screen ends the recovery. A remount of the same screen does not count as leaving. */
function useEndOnLeave() {
  useEffect(() => {
    screens += 1;
    return () => {
      screens -= 1;
      setTimeout(() => void endRecovery(() => screens > 0), 0);
    };
  }, []);
}

function Opening({ code, onStep }: { code: string; onStep: (step: Step) => void }) {
  useEffect(() => {
    let live = true;
    void openRecovery(code).then((outcome) => {
      if (!live) return;
      onStep(
        outcome.ok
          ? { kind: 'form', email: outcome.email }
          : { kind: 'dead', message: outcome.message, retry: outcome.retry },
      );
    });
    return () => {
      live = false;
    };
  }, [code, onStep]);
  return (
    <AuthLayout title="Opening your reset link">
      <View accessibilityLabel="Opening your reset link" accessibilityRole="progressbar">
        <ActivityIndicator color={colors.primary} />
      </View>
    </AuthLayout>
  );
}

function NewPassword({ email, onStep }: { email: string; onStep: (step: Step) => void }) {
  const { status } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  // The form replaces the spinner: typing can start at once.
  const passwordRef = useFocusOnShow<TextInputInstance>();
  const confirmRef = useRef<TextInputInstance>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function submit() {
    if (submitting.current) return;
    const next = {
      password: validateNewPassword(password) ?? undefined,
      confirm: confirm === password ? undefined : MISMATCH_MESSAGE,
    };
    setErrors(next);
    setFormError(null);
    if (next.password || next.confirm) {
      (next.password ? passwordRef : confirmRef).current?.focus();
      return;
    }
    submitting.current = true;
    setPending(true);
    const result = await updateRecoveredPassword(password);
    submitting.current = false;
    if (!mounted.current) return;
    setPending(false);
    if (result.ok) onStep({ kind: 'done', others: result.others });
    else if (result.ended) onStep({ kind: 'dead', message: result.message, retry: false });
    else setFormError(result.message);
  }

  return (
    <AuthLayout title="Choose a new password" subtitle={email ? `For ${email}` : undefined}>
      {formError ? <Banner tone="error" message={formError} /> : null}
      <TextField
        ref={passwordRef}
        label="New password"
        value={password}
        onChangeText={(v) => {
          setPassword(v);
          setErrors((e) => ({ ...e, password: undefined }));
        }}
        error={errors.password}
        editable={!pending}
        passwordToggle
        autoCapitalize="none"
        autoComplete="new-password"
        autoCorrect={false}
        textContentType="newPassword"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => confirmRef.current?.focus()}
      />
      <TextField
        ref={confirmRef}
        label="Confirm new password"
        value={confirm}
        onChangeText={(v) => {
          setConfirm(v);
          setErrors((e) => ({ ...e, confirm: undefined }));
        }}
        error={errors.confirm}
        editable={!pending}
        passwordToggle
        autoCapitalize="none"
        autoComplete="new-password"
        autoCorrect={false}
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
      />
      <PasswordChecklist password={password} />
      <Button
        label="Update password"
        onPress={() => void submit()}
        loading={pending}
        disabled={!isPasswordValid(password)}
      />
      <Button
        label="Cancel"
        variant="ghost"
        inactive={pending}
        onPress={() => router.replace(status === 'signedIn' ? '/' : '/login')}
      />
    </AuthLayout>
  );
}

const DONE_MESSAGES: Record<OtherSessions, string> = {
  signedOut: OTHERS_SIGNED_OUT_MESSAGE,
  retry: OTHERS_RETRY_MESSAGE,
  unconfirmed: OTHERS_UNCONFIRMED_MESSAGE,
};

function Done({
  signedIn,
  others,
  onStep,
}: {
  signedIn: boolean;
  others: OtherSessions;
  onStep: (step: Step) => void;
}) {
  const next = useFocusOnShow<ComponentRef<typeof View>>();
  const [pending, setPending] = useState(false);
  const message = DONE_MESSAGES[others];
  useAnnounce(`Password updated. ${message}`);
  return (
    <AuthLayout title="Password updated">
      {others === 'signedOut' ? (
        <Text>{message}</Text>
      ) : (
        <Banner tone="warning" message={message} />
      )}
      {others === 'retry' ? (
        <Button
          label="Try signing them out again"
          loading={pending}
          onPress={() => {
            setPending(true);
            void retryOtherSignOut().then((result) => {
              setPending(false);
              onStep({ kind: 'done', others: result });
            });
          }}
        />
      ) : null}
      <Button
        ref={next}
        label={signedIn ? 'Go to TripSync' : 'Back to sign in'}
        variant={others === 'retry' ? 'secondary' : 'primary'}
        inactive={pending}
        onPress={() => router.replace(signedIn ? '/' : '/login')}
      />
    </AuthLayout>
  );
}

/** A link opened while someone is signed in: nothing happens to that session without being asked. */
function SignedInFirst({ email }: { email: string | undefined }) {
  const { signOut } = useAuth();
  const [pending, setPending] = useState(false);
  return (
    <AuthLayout title="You are signed in">
      <Text>
        {`Opening this reset link needs you to sign out${email ? ` of ${email}` : ''} on this device first.`}
      </Text>
      <Button
        label="Sign out and continue"
        loading={pending}
        onPress={() => {
          setPending(true);
          void signOut();
        }}
      />
      <Button
        label="Stay signed in"
        variant="secondary"
        inactive={pending}
        onPress={() => router.replace('/')}
      />
    </AuthLayout>
  );
}

function Recovery() {
  const { status, user } = useAuth();
  const params = useLocalSearchParams();
  // What the address said when the screen opened: the address itself is cleaned afterwards.
  const [link] = useState(() => readRecoveryLink(params));
  const [step, setStep] = useState<Step>(() => firstStep(link));
  useEndOnLeave();
  const signedIn = status === 'signedIn';
  // Whether the link may be used: once the screen has been seen signed out. A sign-in that arrives
  // later (another tab) changes nothing here, the recovery being apart from it.
  const [allowed, setAllowed] = useState(!signedIn);
  if (!signedIn && !allowed) setAllowed(true);
  // Until then the address keeps the link, for the person to decide.
  useCleanAddress(allowed && link.kind !== 'empty' ? RESET_PATH : null);

  if (step.kind === 'form') return <NewPassword email={step.email} onStep={setStep} />;

  if (step.kind === 'done') {
    // Keyed: a new outcome is announced and takes the focus again.
    return <Done key={step.others} signedIn={signedIn} others={step.others} onStep={setStep} />;
  }

  if (!allowed) {
    // Nothing to open: the app is the place to be.
    if (link.kind === 'empty') return <Redirect href="/" />;
    if (link.kind === 'code') return <SignedInFirst email={user?.email} />;
  }

  if (step.kind === 'opening' && link.kind === 'code') {
    return <Opening code={link.code} onStep={setStep} />;
  }

  const dead = step.kind === 'dead' ? step : null;
  return (
    <AuthLayout title="Reset link needed">
      <Banner tone={link.kind === 'empty' ? 'info' : 'error'} message={dead?.message ?? ''} />
      {/* A link that was not spent can be tried again, whoever signed in meanwhile. */}
      {dead?.retry ? (
        <Button label="Try again" onPress={() => setStep({ kind: 'opening' })} />
      ) : signedIn ? null : (
        <Button label="Request a new link" onPress={() => router.replace('/forgot-password')} />
      )}
      <Button
        label={signedIn ? 'Go to TripSync' : 'Back to sign in'}
        variant={signedIn && !dead?.retry ? 'primary' : 'secondary'}
        onPress={() => router.replace(signedIn ? '/' : '/login')}
      />
    </AuthLayout>
  );
}

/**
 * /reset-password, where the recovery email returns (web). It exchanges the code on the isolated
 * recovery client, takes the new password and sends the person to sign in with it.
 */
export function ResetPasswordScreen() {
  if (!canUseOAuthRedirect()) return <Redirect href="/login" />;
  return <Recovery />;
}
