import { useEffect } from 'react';
import { Platform } from 'react-native';

const APP = 'TripSync';

/** The title of the page at this address; `section` is the trip page's `?section=`. */
export function pageTitle(pathname: string, section?: string): string {
  const name = pageName(pathname, section);
  return name ? `${name} | ${APP}` : APP;
}

function pageName(pathname: string, section?: string): string | null {
  const fixed: Record<string, string> = {
    '/': 'My Trips',
    '/profile': 'Profile',
    '/login': 'Sign in',
    '/register': 'Create account',
    '/check-email': 'Check your email',
    '/trips/new': 'New trip',
  };
  if (fixed[pathname]) return fixed[pathname];
  if (/^\/invitations\/[^/]+$/.test(pathname)) return 'Invitation';
  const trip = /^\/trips\/[^/]+(\/.*)?$/.exec(pathname);
  if (!trip) return null;
  const rest = trip[1] ?? '';
  if (rest === '/edit') return 'Edit trip';
  if (rest === '/invite') return 'Invite';
  if (rest === '/activities/new') return 'Add activity';
  if (rest.startsWith('/activities/')) return 'Edit activity';
  if (rest !== '' && rest !== '/') return null;
  return section === 'itinerary' ? 'Itinerary' : section === 'members' ? 'Members' : 'Trip';
}

/** Web: keeps the browser's title in step with the address. */
export function usePageTitle(pathname: string, section?: string) {
  const title = pageTitle(pathname, section);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.title = title;
  }, [title]);
}
