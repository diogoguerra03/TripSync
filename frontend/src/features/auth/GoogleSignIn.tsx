import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { useWebBusy } from '@/components/useWebBusy';
import { canUseOAuthRedirect } from '@/lib/supabase/oauthSupport';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import { useAuth } from './AuthProvider';

export const GOOGLE_LABEL = 'Continue with Google';

/** The browser did not leave: the button becomes usable again after this long. */
export const GOOGLE_RELEASE_MS = 15_000;

/**
 * The standard four-colour Google "G", unmodified, as Google's branding guidelines require. An
 * inline SVG address: only the web shows the button.
 */
const GOOGLE_G = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' +
    '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
    '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>' +
    '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>' +
    '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>' +
    '</svg>',
)}`;

/**
 * Starting a Google sign-in from a form. `lockRef` is the form's own "already submitting" flag: it is
 * taken for as long as the browser is leaving, so the two ways in cannot both run.
 */
export function useGoogleSignIn(
  lockRef: RefObject<boolean>,
  setError: (message: string | null) => void,
) {
  const { signInWithGoogle } = useAuth();
  const [pending, setPending] = useState(false);
  const holding = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const release = useCallback(() => {
    if (!holding.current) return;
    holding.current = false;
    lockRef.current = false;
    clearTimeout(timer.current);
    setPending(false);
  }, [lockRef]);

  useEffect(() => {
    if (!canUseOAuthRedirect()) return;
    // Coming Back from Google can restore this page as it was left, spinner and all.
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) release();
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, [release]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const start = useCallback(async () => {
    if (lockRef.current) return;
    lockRef.current = true;
    holding.current = true;
    setPending(true);
    setError(null);
    const result = await signInWithGoogle();
    if (result.ok) {
      timer.current = setTimeout(release, GOOGLE_RELEASE_MS);
    } else {
      release();
      setError(result.message);
    }
  }, [lockRef, release, setError, signInWithGoogle]);

  return { pending, start: () => void start() };
}

type GoogleSignInProps = { onPress: () => void; loading: boolean; disabled: boolean };

/** The Google button and the "or" before the email form. Nothing where OAuth is not offered. */
export function GoogleSignIn(props: GoogleSignInProps) {
  return canUseOAuthRedirect() ? <GoogleButton {...props} /> : null;
}

/** Light theme of Google's guidelines (white, #747775 stroke, #1F1F1F text), TripSync's shape. */
function GoogleButton({ onPress, loading, disabled }: GoogleSignInProps) {
  const node = useRef<ComponentRef<typeof View>>(null);
  const off = loading || disabled;
  // Like `Button`: never natively disabled, so a keyboard keeps its place.
  useWebBusy(node, off, false);
  return (
    <View style={styles.group}>
      <Pressable
        ref={node}
        accessibilityRole="button"
        accessibilityLabel={GOOGLE_LABEL}
        accessibilityState={{ disabled: off, busy: loading }}
        aria-busy={loading}
        onPress={off ? undefined : onPress}
        style={({ pressed }) => [
          styles.button,
          pressed && !off && styles.pressed,
          off && styles.off,
        ]}
      >
        <Image source={{ uri: GOOGLE_G }} alt="" aria-hidden style={styles.logo} />
        <Text variant="label" style={styles.label}>
          {GOOGLE_LABEL}
        </Text>
        {loading ? (
          <ActivityIndicator size="small" color={colors.muted} style={styles.spinner} aria-hidden />
        ) : null}
      </Pressable>
      <View style={styles.divider}>
        <View style={styles.line} />
        <Text variant="caption" color="muted">
          or
        </Text>
        <View style={styles.line} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.lg },
  button: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#747775',
    backgroundColor: '#FFFFFF',
    cursor: 'pointer',
  },
  pressed: { backgroundColor: '#F2F2F2' },
  off: { borderColor: colors.border, cursor: 'auto' },
  logo: { width: 20, height: 20 },
  label: { color: '#1F1F1F', fontWeight: '500' },
  // Out of the flow, so the logo and label do not shift while loading.
  spinner: { position: 'absolute', right: spacing.md },
  divider: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  line: { flex: 1, height: 1, backgroundColor: colors.border },
});
