import { Link } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View, type TextInputInstance } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';
import { useCaptcha } from '@/lib/turnstile/useCaptcha';
import { MIN_TOUCH, spacing } from '@/theme';

import { AuthFooterLink } from './AuthFooterLink';
import { AuthLayout } from './AuthLayout';
import { useAuth } from './AuthProvider';
import { GoogleSignIn, useGoogleSignIn } from './GoogleSignIn';
import { validateEmail, validateLoginPassword } from './validation';

export function LoginScreen() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  // Shares `submitting`, so only one way of signing in can be under way.
  const google = useGoogleSignIn(submitting, setFormError);
  const busy = pending || google.pending;
  const captcha = useCaptcha();

  async function submit() {
    if (submitting.current) return;
    const next = {
      email: validateEmail(email) ?? undefined,
      password: validateLoginPassword(password) ?? undefined,
    };
    setErrors(next);
    setFormError(null);
    if (next.email || next.password) {
      (next.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    // The single-use token is taken here, after the checks above, so a form that is not sent keeps it.
    const check = captcha.take();
    if (!check.ok) {
      if (!check.shown) setFormError(check.message);
      return;
    }

    submitting.current = true;
    setPending(true);
    const result = await (check.token
      ? signIn(email, password, check.token)
      : signIn(email, password));
    submitting.current = false;
    setPending(false);
    captcha.refresh(); // the token is spent whatever the outcome
    // On success the auth guard replaces this screen, so there is nothing to navigate to here.
    if (!result.ok) setFormError(result.message);
  }

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Welcome back. Sign in to plan your trips."
      footer={
        <AuthFooterLink prompt="New to TripSync?" label="Create an account" href="/register" />
      }
    >
      {formError ? <Banner tone="error" message={formError} /> : null}
      <GoogleSignIn onPress={google.start} loading={google.pending} disabled={pending} />
      <TextField
        ref={emailRef}
        label="Email"
        value={email}
        onChangeText={(v) => {
          setEmail(v);
          if (errors.email) setErrors((e) => ({ ...e, email: undefined }));
        }}
        error={errors.email}
        editable={!busy}
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <View style={styles.password}>
        <TextField
          ref={passwordRef}
          label="Password"
          value={password}
          onChangeText={(v) => {
            setPassword(v);
            if (errors.password) setErrors((e) => ({ ...e, password: undefined }));
          }}
          error={errors.password}
          editable={!busy}
          passwordToggle
          autoCapitalize="none"
          autoComplete="current-password"
          autoCorrect={false}
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        {/* Recovery needs the same browser support as Google sign-in (PKCE). */}
        {canUseOAuthRedirect() ? (
          <Link href="/forgot-password" accessibilityRole="link" style={styles.forgot}>
            <Text variant="label" color="primary">
              Forgot password?
            </Text>
          </Link>
        ) : null}
      </View>
      {captcha.widget}
      <Button
        label="Sign in"
        onPress={() => void submit()}
        loading={pending}
        inactive={google.pending}
      />
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  password: { gap: spacing.xs },
  // Discreet, against the right edge; the padding keeps the target 44 high.
  forgot: { alignSelf: 'flex-end', paddingVertical: (MIN_TOUCH - 20) / 2 },
});
