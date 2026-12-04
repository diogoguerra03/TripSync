import { useRef, useState } from 'react';
import { type TextInputInstance } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { TextField } from '@/components/TextField';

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

    submitting.current = true;
    setPending(true);
    const result = await signIn(email, password);
    submitting.current = false;
    setPending(false);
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
      <Button
        label="Sign in"
        onPress={() => void submit()}
        loading={pending}
        inactive={google.pending}
      />
    </AuthLayout>
  );
}
