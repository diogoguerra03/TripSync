import type { Session, User } from '@supabase/supabase-js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, Platform } from 'react-native';

import { signOutLocal } from '@/api/client';
import { isDefinitiveSessionError, isNetworkAuthError } from '@/api/sessionErrors';
import { supabase } from '@/lib/supabase';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';

import { normalizeDisplayName, normalizeEmail } from './validation';

/**
 * loading: the stored session has not been read yet. unavailable: a session is stored but it could
 * not be checked or refreshed because the server cannot be reached (offline start). The user is
 * neither signed in nor signed out, and the session is kept.
 */
export type AuthStatus = 'loading' | 'signedIn' | 'signedOut' | 'unavailable';

export type SignInResult = { ok: true } | { ok: false; message: string };
export type SignUpResult =
  { ok: true; needsEmailConfirmation: boolean } | { ok: false; message: string };

export const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password.';
export const SIGN_UP_FAILED_MESSAGE =
  'We could not create your account. Check your details and try again.';
export const NETWORK_MESSAGE = 'Could not reach the server. Check your connection and try again.';
export const RATE_LIMIT_MESSAGE = 'Too many attempts. Please wait a moment and try again.';
export const TEMPORARY_PROBLEM_MESSAGE =
  'Something went wrong on our side. Please try again in a moment.';
export const EMAIL_NOT_CONFIRMED_MESSAGE = 'Please confirm your email address to sign in.';
export const WEAK_PASSWORD_MESSAGE = 'Please choose a stronger password and try again.';
/** Supabase refused the security-check token (expired, already used, or rejected). */
export const CAPTCHA_REJECTED_MESSAGE =
  'The security check expired or was not accepted. Please try again.';

export const GOOGLE_START_FAILED_MESSAGE = 'Could not open Google sign-in. Please try again.';
/** Where Google sign-in returns to (see `OAuthCallbackScreen`). */
export const CALLBACK_PATH = '/auth/callback';

/** How long the stored session may take to be read before the retry screen replaces the spinner. */
const LOADING_TIMEOUT_MS = 8_000;

type AuthContextValue = {
  status: AuthStatus;
  session: Session | null;
  user: User | null;
  /** `captchaToken`: the single-use security-check token, when this build asks for one. */
  signIn: (email: string, password: string, captchaToken?: string) => Promise<SignInResult>;
  signUp: (
    email: string,
    password: string,
    displayName: string,
    captchaToken?: string,
  ) => Promise<SignUpResult>;
  /**
   * Sign-in and sign-up with Google (web only): leaves for Google, so success means the browser is
   * already navigating away. The session arrives at /auth/callback.
   */
  signInWithGoogle: () => Promise<SignInResult>;
  /** Signs out of this device only. Always ends signed out, even offline. */
  signOut: () => Promise<void>;
  /** Reads the stored session again after `unavailable` (the server could not be reached). */
  retrySession: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

type AuthFailure = { name?: unknown; code?: unknown; status?: unknown };

/**
 * Maps a supabase-js auth error to a message that is safe to show: chosen from `code` and `status`
 * (never the server's text) and never says whether an address is registered. Returns null when
 * nothing specific applies, so each caller picks its own generic message.
 */
export function messageForAuthError(error: AuthFailure): string | null {
  const { code, status } = error;
  if (code === 'captcha_failed') return CAPTCHA_REJECTED_MESSAGE;
  if (
    code === 'over_request_rate_limit' ||
    code === 'over_email_send_rate_limit' ||
    status === 429
  ) {
    return RATE_LIMIT_MESSAGE;
  }
  const serverError = typeof status === 'number' && status >= 500;
  // Transport failures have no HTTP status (0); 5xx is the server having a bad moment.
  if (isNetworkAuthError(error) && !serverError) return NETWORK_MESSAGE;
  if (serverError || code === 'unexpected_failure') return TEMPORARY_PROBLEM_MESSAGE;
  return null;
}

function signInFailureMessage(error: AuthFailure): string {
  const specific = messageForAuthError(error);
  if (specific) return specific;
  // GoTrue only answers email_not_confirmed after the password was verified, so this does not tell
  // someone without the password whether an address is registered. A wrong password and an unknown
  // address both come back as invalid_credentials.
  if (error.code === 'email_not_confirmed') return EMAIL_NOT_CONFIRMED_MESSAGE;
  return INVALID_CREDENTIALS_MESSAGE;
}

function signUpFailureMessage(error: AuthFailure): string {
  const specific = messageForAuthError(error);
  if (specific) return specific;
  // Describes the password the caller just typed, not the account. Everything else stays generic so
  // a failure never explains whether the address is already registered.
  if (error.code === 'weak_password') return WEAK_PASSWORD_MESSAGE;
  return SIGN_UP_FAILED_MESSAGE;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // undefined = the stored session has not been read yet.
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [unreachable, setUnreachable] = useState(false);
  // Bumped to read the stored session again, outside of the auth state callback.
  const [recheck, setRecheck] = useState(0);
  const signingOut = useRef(false);

  useEffect(() => {
    // The callback must stay synchronous and must not call back into supabase.auth (it runs while
    // the client holds its auth lock, so awaiting another auth call here would deadlock). Plain
    // React state updates are safe; anything else belongs in an effect that reacts to the state.
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      // Between "Log out" and the end of the sign-out call a late token refresh must not bring the
      // session back into the UI.
      if (signingOut.current && next) return;
      // supabase-js reports INITIAL_SESSION without a session both when none is stored and when the
      // stored one could not be refreshed for lack of a connection (it keeps that session). The two
      // cannot be told apart here, so the effect below reads the stored session again.
      if (event === 'INITIAL_SESSION' && !next) {
        setRecheck((n) => n + 1);
        return;
      }
      // SIGNED_OUT is only emitted when the session is really gone (sign-out, or the server
      // rejected the refresh token); transient refresh failures emit nothing.
      setSession(next);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (recheck === 0) return;
    let cancelled = false;
    (async () => {
      let found: Session | null = null;
      let offline = false;
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) offline = !isDefinitiveSessionError(error);
        else found = data.session;
      } catch {
        offline = true;
      }
      if (cancelled) return;
      setUnreachable(offline);
      // A sign-in or sign-out event that arrived meanwhile wins over this older answer.
      if (!offline) setSession((current) => (current === undefined ? found : current));
    })();
    return () => {
      cancelled = true;
    };
  }, [recheck]);

  // With an expired access token and no connection supabase-js retries the refresh with backoff for
  // about half a minute before it reports anything. Do not leave a bare spinner that long: offer
  // the retry screen. If the answer still arrives, the state change below simply replaces it.
  useEffect(() => {
    if (session !== undefined) return;
    const timer = setTimeout(() => setUnreachable(true), LOADING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [session]);

  // Native apps have no visibility events: only refresh tokens while the app is in the foreground.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (AppState.currentState === 'active') supabase.auth.startAutoRefresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') supabase.auth.startAutoRefresh();
      else supabase.auth.stopAutoRefresh();
    });
    return () => {
      sub.remove();
      supabase.auth.stopAutoRefresh();
    };
  }, []);

  // The backend creates the profile on the first authenticated call to /me: `QueryProvider` makes it
  // through the shared current-user query (`useCurrentUser`) once per sign-in.

  const signIn = useCallback<AuthContextValue['signIn']>(async (email, password, captchaToken) => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: normalizeEmail(email),
        password,
        ...(captchaToken ? { options: { captchaToken } } : {}),
      });
      if (!error) return { ok: true };
      return { ok: false, message: signInFailureMessage(error) };
    } catch {
      return { ok: false, message: NETWORK_MESSAGE };
    }
  }, []);

  const signUp = useCallback<AuthContextValue['signUp']>(
    async (email, password, displayName, captchaToken) => {
      try {
        const { data, error } = await supabase.auth.signUp({
          email: normalizeEmail(email),
          password,
          // The backend reads user_metadata.full_name first when it creates the profile.
          options: {
            data: { full_name: normalizeDisplayName(displayName) },
            ...(captchaToken ? { captchaToken } : {}),
          },
        });
        if (error) return { ok: false, message: signUpFailureMessage(error) };
        // With email confirmation on, no session comes back. Supabase answers an already registered
        // address the same way, so the caller cannot tell the two cases apart.
        return { ok: true, needsEmailConfirmation: !data.session };
      } catch {
        return { ok: false, message: NETWORK_MESSAGE };
      }
    },
    [],
  );

  const signInWithGoogle = useCallback<AuthContextValue['signInWithGoogle']>(async () => {
    const failed = { ok: false, message: GOOGLE_START_FAILED_MESSAGE } as const;
    if (!canUseOAuthRedirect()) return failed;
    try {
      // No `scopes`: Supabase asks Google for the basic identity only (openid, email, profile).
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}${CALLBACK_PATH}`,
          // After signing out, let the next person choose an account instead of reusing Google's.
          queryParams: { prompt: 'select_account' },
        },
      });
      return error ? failed : { ok: true };
    } catch {
      return failed;
    }
  }, []);

  const signOut = useCallback(async () => {
    signingOut.current = true;
    // Forget the user in the UI first: nothing signed-in (and no profile) stays on screen while the
    // client clears its storage, and the screen is left even if that call is slow or fails.
    setSession(null);
    setUnreachable(false);
    try {
      // Local scope: this device only. Other devices keep their sessions.
      await signOutLocal();
    } finally {
      signingOut.current = false;
    }
  }, []);

  const retrySession = useCallback(() => setRecheck((n) => n + 1), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status:
        session === undefined
          ? unreachable
            ? 'unavailable'
            : 'loading'
          : session
            ? 'signedIn'
            : 'signedOut',
      session: session ?? null,
      user: session?.user ?? null,
      signIn,
      signUp,
      signInWithGoogle,
      signOut,
      retrySession,
    }),
    [session, unreachable, signIn, signUp, signInWithGoogle, signOut, retrySession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.');
  return ctx;
}
