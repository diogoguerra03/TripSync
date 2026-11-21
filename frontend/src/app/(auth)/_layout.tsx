import { Stack } from 'expo-router';

/**
 * Screens of this group are only reachable while signed out. Without an explicit initial route the
 * navigator opens the alphabetically first screen (check-email) whenever it is entered without a
 * URL of its own, for example when the auth guard flips after sign-out. Always start at Sign in.
 */
export const unstable_settings = { initialRouteName: 'login' };

export default function AuthLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
