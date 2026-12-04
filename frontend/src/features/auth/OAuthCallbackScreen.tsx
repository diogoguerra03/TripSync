import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';
import { colors } from '@/theme';

import { AuthLayout } from './AuthLayout';
import { CALLBACK_PATH, NETWORK_MESSAGE, useAuth } from './AuthProvider';
import {
  completeOAuthSignIn,
  readCallback,
  type CallbackRequest,
  type OAuthFailure,
} from './oauth';

/** How long the exchange may take before the way back is offered. */
export const CALLBACK_TIMEOUT_MS = 20_000;

/** Takes the one-time code out of the address bar and this history entry. */
function useCleanAddress() {
  useEffect(() => {
    // Only rendered where OAuth is offered, that is in a browser.
    // After the router, which writes the address of the screen it has just mounted.
    const timer = setTimeout(() => {
      if (window.location.pathname === CALLBACK_PATH) {
        window.history.replaceState(window.history.state, '', CALLBACK_PATH);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);
}

function Exchange({ request }: { request: Exclude<CallbackRequest, { kind: 'empty' }> }) {
  const [failure, setFailure] = useState<OAuthFailure | null>(
    request.kind === 'failed' ? request.failure : null,
  );
  useCleanAddress();

  useEffect(() => {
    if (request.kind !== 'code') return;
    let live = true;
    // A late success still signs in: the auth state, not this screen, opens the app.
    const timer = setTimeout(
      () => setFailure({ ok: false, cancelled: false, message: NETWORK_MESSAGE }),
      CALLBACK_TIMEOUT_MS,
    );
    void completeOAuthSignIn(request.code).then((outcome) => {
      if (!live) return;
      clearTimeout(timer);
      if (!outcome.ok) setFailure(outcome);
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [request]);

  if (!failure) {
    return (
      <AuthLayout title="Signing you in">
        <View accessibilityLabel="Signing you in" accessibilityRole="progressbar">
          <ActivityIndicator color={colors.primary} />
        </View>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={failure.cancelled ? 'Sign-in cancelled' : 'Sign-in not completed'}>
      <Banner tone={failure.cancelled ? 'info' : 'error'} message={failure.message} />
      <Button label="Back to sign in" onPress={() => router.replace('/login')} />
    </AuthLayout>
  );
}

/**
 * /auth/callback, where a Google sign-in returns. Signed out, it exchanges the code (or says why
 * there is none); once a session exists it only leaves for the app, whose own gates (username
 * setup first) apply as for any sign-in. An existing session is never replaced by a code.
 */
export function OAuthCallbackScreen() {
  const { status } = useAuth();
  const params = useLocalSearchParams();
  // What the address said when the screen opened: the address itself is cleaned afterwards.
  const [request] = useState(() => readCallback(params));

  if (status === 'signedIn') return <Redirect href="/" />;
  // No Google sign-in here (native, or an insecure origin): a stray link goes to Sign in.
  if (!canUseOAuthRedirect() || request.kind === 'empty') return <Redirect href="/login" />;
  return <Exchange request={request} />;
}
