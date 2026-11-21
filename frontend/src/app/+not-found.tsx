import { Redirect } from 'expo-router';

import { useAuth } from '@/features/auth/AuthProvider';

/**
 * Protected routes that are not available (a deep link to /profile while signed out, /login while
 * signed in) and unknown URLs end up here. Send the user to the entry point that fits their
 * status: the login screen, or the home tab.
 */
export default function NotFound() {
  const { status } = useAuth();
  return <Redirect href={status === 'signedIn' ? '/' : '/login'} />;
}
