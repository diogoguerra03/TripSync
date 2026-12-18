import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View, type TextInputInstance } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { useToast } from '@/components/feedback';
import { ModalSheet } from '@/components/ModalSheet';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { PasswordChecklist } from '@/features/auth/PasswordChecklist';
import {
  isPasswordValid,
  validateConfirmPassword,
  validateNewPassword,
} from '@/features/auth/validation';
import { useCaptcha } from '@/lib/turnstile/useCaptcha';
import { colors, spacing } from '@/theme';

import {
  changePassword,
  CODE_SENT_MESSAGE,
  loadPasswordAccount,
  requestCode,
  type PasswordAccount,
} from './changePassword';

export const CURRENT_REQUIRED_MESSAGE = 'Enter your current password.';
export const CODE_REQUIRED_MESSAGE = 'Enter the code from the email.';
export const PROVIDER_ACCOUNT_MESSAGE =
  'You sign in with Google, so there is no TripSync password to change. Manage your sign-in in your Google account.';
export const OTHERS_SIGNED_OUT_NOTE =
  'Other devices were signed out. One that is already open may keep access for a short while.';
export const OTHERS_UNCONFIRMED_NOTE =
  "Password changed. We couldn't confirm that other devices were signed out.";

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/profile');
}

/**
 * Change password, a dialog over Profile (a transparent modal route, see RootNavigator). The secrets
 * only ever live in this component's state and go straight to Supabase (see `changePassword.ts` for
 * what the server enforces); they are cleared on success, on close and when a code is asked for.
 */
export function ChangePasswordScreen() {
  const toast = useToast();
  const captcha = useCaptcha();
  const [account, setAccount] = useState<PasswordAccount | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [errors, setErrors] = useState<{
    current?: string;
    password?: string;
    confirm?: string;
    code?: string;
  }>({});
  const [formMessage, setFormMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const alive = useRef(true);
  const currentRef = useRef<TextInputInstance>(null);
  const nextRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);
  const codeRef = useRef<TextInputInstance>(null);

  useEffect(() => {
    alive.current = true;
    void loadPasswordAccount().then((a) => alive.current && setAccount(a));
    return () => {
      alive.current = false;
    };
  }, []);

  // The code field appears below the others (out of sight on a small screen): take the focus there,
  // which also scrolls it into view and lets the screen reader read the banner that explains it.
  useEffect(() => {
    if (needsCode) codeRef.current?.focus();
  }, [needsCode]);

  function wipe() {
    setCurrent('');
    setNext('');
    setConfirm('');
    setCode('');
  }

  async function submit() {
    if (submitting.current || account?.kind !== 'password') return;
    const found = {
      current: current ? undefined : CURRENT_REQUIRED_MESSAGE,
      password: validateNewPassword(next) ?? undefined,
      confirm: validateConfirmPassword(next, confirm) ?? undefined,
      code: needsCode && !code.trim() ? CODE_REQUIRED_MESSAGE : undefined,
    };
    setErrors(found);
    setFormMessage(null);
    const firstBad = found.current
      ? currentRef
      : found.password
        ? nextRef
        : found.confirm
          ? confirmRef
          : found.code
            ? codeRef
            : null;
    if (firstBad) {
      firstBad.current?.focus();
      return;
    }
    // The current-password check is a sign-in request, which Supabase protects when CAPTCHA is on: it
    // needs its own single-use token. The code step makes no sign-in request, so it needs none.
    let captchaToken: string | undefined;
    if (!needsCode) {
      const check = captcha.take();
      if (!check.ok) {
        if (!check.shown) setFormMessage({ tone: 'error', text: check.message });
        return;
      }
      captchaToken = check.token;
    }
    submitting.current = true;
    setPending(true);
    const result = await changePassword({
      email: account.email,
      current,
      next,
      code: needsCode ? code.trim() : undefined,
      captchaToken,
    });
    submitting.current = false;
    if (!alive.current) return;
    setPending(false);
    if (!needsCode) captcha.refresh(); // the token is spent whatever the outcome
    if (result.ok) {
      wipe();
      try {
        toast.success(
          result.others === 'signedOut'
            ? `Password changed. ${OTHERS_SIGNED_OUT_NOTE}`
            : OTHERS_UNCONFIRMED_NOTE,
          { id: 'password-changed' },
        );
      } catch {
        // A toast is a courtesy.
      }
      leave();
      return;
    }
    if (result.ended) {
      wipe();
      setFormMessage({ tone: 'error', text: result.message });
      return;
    }
    if (result.needsCode) {
      setNeedsCode(true);
      if (result.field === 'code') setErrors({ code: result.message });
      else setFormMessage({ tone: 'info', text: result.message });
      setCode('');
      return;
    }
    if (result.field === 'current') setErrors({ current: result.message });
    else if (result.field === 'password') setErrors({ password: result.message });
    else setFormMessage({ tone: 'error', text: result.message });
  }

  async function resendCode() {
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    const result = await requestCode();
    submitting.current = false;
    if (!alive.current) return;
    setPending(false);
    setFormMessage({
      tone: result.message === CODE_SENT_MESSAGE ? 'info' : 'error',
      text: result.message,
    });
  }

  const loading = account === null;
  const passwordForm = account?.kind === 'password';

  return (
    <ModalSheet
      title="Change password"
      subtitle={passwordForm ? 'Choose a new password for your account.' : undefined}
      onClose={() => {
        wipe();
        leave();
      }}
      closeDisabled={pending}
      footer={
        <View style={styles.footer}>
          <Button
            label={passwordForm ? 'Cancel' : 'Close'}
            variant="ghost"
            inactive={pending}
            onPress={() => {
              wipe();
              leave();
            }}
          />
          {passwordForm ? (
            <Button
              label="Save password"
              onPress={() => void submit()}
              loading={pending}
              inactive={!current || !isPasswordValid(next) || next !== confirm}
            />
          ) : null}
        </View>
      }
    >
      {loading ? (
        <View accessibilityLabel="Loading" accessibilityRole="progressbar" style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : account.kind === 'failed' ? (
        <Banner tone="error" message={account.message} />
      ) : account.kind === 'provider' ? (
        <Text>{PROVIDER_ACCOUNT_MESSAGE}</Text>
      ) : (
        <View style={styles.form}>
          {formMessage ? (
            <Banner
              tone={formMessage.tone === 'info' ? 'info' : 'error'}
              message={formMessage.text}
            />
          ) : null}
          <TextField
            ref={currentRef}
            label="Current password"
            value={current}
            onChangeText={(v) => {
              setCurrent(v);
              setErrors((e) => ({ ...e, current: undefined }));
            }}
            error={errors.current}
            editable={!pending}
            passwordToggle
            autoCapitalize="none"
            autoComplete="current-password"
            autoCorrect={false}
            textContentType="password"
            returnKeyType="next"
            blurOnSubmit={false} // react-native-web has no submitBehavior yet
            onSubmitEditing={() => nextRef.current?.focus()}
          />
          <TextField
            ref={nextRef}
            label="New password"
            value={next}
            onChangeText={(v) => {
              setNext(v);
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
            blurOnSubmit={false} // react-native-web has no submitBehavior yet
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
            returnKeyType={needsCode ? 'next' : 'go'}
            blurOnSubmit={false} // react-native-web has no submitBehavior yet
            onSubmitEditing={() => (needsCode ? codeRef.current?.focus() : void submit())}
          />
          <PasswordChecklist password={next} />
          {needsCode ? null : captcha.widget}
          {needsCode ? (
            <>
              <TextField
                ref={codeRef}
                label="Confirmation code"
                value={code}
                onChangeText={(v) => {
                  setCode(v);
                  setErrors((e) => ({ ...e, code: undefined }));
                }}
                error={errors.code}
                editable={!pending}
                autoCapitalize="none"
                autoComplete="one-time-code"
                autoCorrect={false}
                textContentType="oneTimeCode"
                keyboardType="number-pad"
                returnKeyType="go"
                blurOnSubmit={false} // react-native-web has no submitBehavior yet
                onSubmitEditing={() => void submit()}
              />
              <Button
                label="Send a new code"
                variant="ghost"
                inactive={pending}
                onPress={() => void resendCode()}
              />
            </>
          ) : null}
        </View>
      )}
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.lg },
  center: { alignItems: 'center', paddingVertical: spacing.xl },
  footer: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.md },
});
