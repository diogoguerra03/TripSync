import { Redirect, router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';
import type { ComponentRef } from 'react';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useAnnounce } from '@/components/useAnnounce';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';
import { useCaptcha } from '@/lib/turnstile/useCaptcha';
import { colors, radii } from '@/theme';

import { AuthFooterLink } from './AuthFooterLink';
import { AuthLayout } from './AuthLayout';
import { requestPasswordReset } from './passwordRecovery';
import { useFocusOnShow } from './useFocusOnShow';
import { validateEmail } from './validation';

/** The same words whether or not the address has an account. */
export const REQUEST_SENT_MESSAGE =
  'If that address has an account, we have sent it a link to choose a new password.';

function Sent() {
  const back = useFocusOnShow<ComponentRef<typeof View>>();
  useAnnounce(REQUEST_SENT_MESSAGE);
  return (
    <AuthLayout
      title="Check your email"
      badge={
        <View style={styles.badge}>
          <Icon name="mail-outline" size={36} color={colors.primary} />
        </View>
      }
    >
      <Text>{REQUEST_SENT_MESSAGE}</Text>
      <Text color="muted">
        Open the newest message in this browser. If nothing arrives, check your spam folder and wait
        a few minutes before asking again.
      </Text>
      <Button ref={back} label="Back to sign in" onPress={() => router.replace('/login')} />
    </AuthLayout>
  );
}

function RequestForm() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const submitting = useRef(false);
  const emailRef = useRef<TextInputInstance>(null);
  const mounted = useRef(true);
  const captcha = useCaptcha();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function submit() {
    if (submitting.current) return;
    const problem = validateEmail(email) ?? undefined;
    setError(problem);
    setFormError(null);
    if (problem) {
      emailRef.current?.focus();
      return;
    }
    const check = captcha.take();
    if (!check.ok) {
      if (!check.shown) setFormError(check.message);
      return;
    }
    submitting.current = true;
    setPending(true);
    const result = await requestPasswordReset(email, check.token);
    submitting.current = false;
    if (!mounted.current) return;
    setPending(false);
    captcha.refresh(); // the token is spent whatever the outcome
    if (result.ok) setSent(true);
    else setFormError(result.message);
  }

  if (sent) return <Sent />;
  return (
    <AuthLayout
      title="Reset password"
      subtitle="We will email you a link to choose a new one."
      footer={<AuthFooterLink prompt="Remembered it?" label="Sign in" href="/login" />}
    >
      {formError ? <Banner tone="error" message={formError} /> : null}
      <TextField
        ref={emailRef}
        label="Email"
        value={email}
        onChangeText={(v) => {
          setEmail(v);
          if (error) setError(undefined);
        }}
        error={error}
        editable={!pending}
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="send"
        onSubmitEditing={() => void submit()}
      />
      {captcha.widget}
      <Button label="Send reset link" onPress={() => void submit()} loading={pending} />
    </AuthLayout>
  );
}

/** /forgot-password (signed out, web): asks for the recovery email. */
export function ForgotPasswordScreen() {
  // The link needs PKCE in a browser that can keep the verifier.
  if (!canUseOAuthRedirect()) return <Redirect href="/login" />;
  return <RequestForm />;
}

const styles = StyleSheet.create({
  badge: {
    width: 72,
    height: 72,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
