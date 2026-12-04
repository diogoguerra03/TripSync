import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { type TextInputInstance } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { TextField } from '@/components/TextField';

import { AuthFooterLink } from './AuthFooterLink';
import { AuthLayout } from './AuthLayout';
import { useAuth } from './AuthProvider';
import { GoogleSignIn, useGoogleSignIn } from './GoogleSignIn';
import { PasswordChecklist } from './PasswordChecklist';
import {
  isPasswordValid,
  validateDisplayName,
  validateEmail,
  validateNewPassword,
} from './validation';

type Errors = { name?: string; email?: string; password?: string };

export function RegisterScreen() {
  const { signUp } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  // Signing in elsewhere (another tab) removes this screen while the request runs.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const nameRef = useRef<TextInputInstance>(null);
  const emailRef = useRef<TextInputInstance>(null);
  const passwordRef = useRef<TextInputInstance>(null);
  const passwordValid = isPasswordValid(password);
  // Shares `submitting`, so only one way of signing up can be under way.
  const google = useGoogleSignIn(submitting, setFormError);
  const busy = pending || google.pending;

  function clear(field: keyof Errors) {
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  }

  async function submit() {
    if (submitting.current) return;
    const next: Errors = {
      name: validateDisplayName(name) ?? undefined,
      email: validateEmail(email) ?? undefined,
      password: validateNewPassword(password) ?? undefined,
    };
    setErrors(next);
    setFormError(null);
    if (next.name || next.email || next.password) {
      (next.name ? nameRef : next.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    submitting.current = true;
    setPending(true);
    const result = await signUp(email, password, name);
    submitting.current = false;
    setPending(false);

    if (!result.ok) {
      setFormError(result.message);
    } else if (result.needsEmailConfirmation && mounted.current) {
      // Same screen whether or not the address was already registered.
      router.replace('/check-email');
    }
    // Otherwise a session exists and the auth guard moves the user into the app.
  }

  return (
    <AuthLayout
      title="Create account"
      subtitle="Plan trips together with friends and family."
      footer={<AuthFooterLink prompt="Already have an account?" label="Sign in" href="/login" />}
    >
      {formError ? <Banner tone="error" message={formError} /> : null}
      <GoogleSignIn onPress={google.start} loading={google.pending} disabled={pending} />
      <TextField
        ref={nameRef}
        label="Display name"
        value={name}
        onChangeText={(v) => {
          setName(v);
          clear('name');
        }}
        error={errors.name}
        editable={!busy}
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => emailRef.current?.focus()}
      />
      <TextField
        ref={emailRef}
        label="Email"
        value={email}
        onChangeText={(v) => {
          setEmail(v);
          clear('email');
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
          clear('password');
        }}
        error={errors.password}
        editable={!busy}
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
        label="Create account"
        onPress={() => void submit()}
        loading={pending}
        disabled={!passwordValid}
        inactive={google.pending}
      />
    </AuthLayout>
  );
}
