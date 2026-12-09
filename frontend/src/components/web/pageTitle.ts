import { useEffect, useRef } from 'react';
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
    '/auth/callback': 'Signing in',
    '/forgot-password': 'Forgot password',
    '/reset-password': 'Reset password',
    '/trips/new': 'New trip',
  };
  if (fixed[pathname]) return fixed[pathname];
  if (/^\/invitations\/[^/]+$/.test(pathname)) return 'Invitation';
  const trip = /^\/trips\/[^/]+(\/.*)?$/.exec(pathname);
  if (!trip) return null;
  const rest = trip[1] ?? '';
  if (rest === '/edit') return 'Edit trip';
  if (rest === '/invite') return 'Invite';
  if (rest === '/cover') return 'Trip cover';
  if (rest === '/currency') return 'Trip currency';
  if (rest === '/budget') return 'Trip budget';
  if (rest === '/expenses/new') return 'Add expense';
  if (rest === '/payments/new') return 'Record payment';
  if (rest.startsWith('/payments/')) return 'Payment record';
  if (rest.startsWith('/expenses/edit/')) return 'Edit expense';
  if (rest.startsWith('/expenses/')) return 'Expense';
  if (rest === '/activities/new') return 'Add activity';
  if (rest === '/activities/optimize') return 'Optimize day';
  if (rest.startsWith('/activities/')) return 'Edit activity';
  if (rest !== '' && rest !== '/') return null;
  // Every section by its name (the trip's bar on phones shows Checklists and Members under More,
  // so the title is one more place that says where the user is); the Overview is the trip itself.
  return section && Object.hasOwn(SECTION_TITLES, section) ? SECTION_TITLES[section] : 'Trip';
}

const SECTION_TITLES: Record<string, string> = {
  itinerary: 'Itinerary',
  bookings: 'Bookings',
  expenses: 'Expenses',
  checklists: 'Checklists',
  members: 'Members',
};

/**
 * Writes the title so that the browser takes note even when `document.title` already reads that:
 * setting the same text again is ignored, and the tab may be showing another one (see below).
 */
function write(title: string) {
  document.title = '';
  document.title = title;
}

/**
 * Web: keeps the browser's title in step with the address.
 *
 * The browser keeps a title for each history entry, and a title written now belongs to the entry it
 * is on now. The router moves the history after React has rendered the new address: it pushes a
 * moment later, and going back (closing a dialog) only arrives with `popstate`. Written at once,
 * a dialog's title would rename the page under it, and that name would come back when the dialog
 * closes. So the title is written after the router's turn, and again on every arrival at an entry.
 */
export function usePageTitle(pathname: string, section?: string) {
  const title = pageTitle(pathname, section);
  const latest = useRef(title);

  useEffect(() => {
    latest.current = title;
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const timer = setTimeout(() => write(title), 0);
    return () => clearTimeout(timer);
  }, [title, pathname]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arrived = () => {
      clearTimeout(timer);
      // After the router, which may be answering the same event.
      timer = setTimeout(() => write(latest.current), 0);
    };
    window.addEventListener('popstate', arrived);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', arrived);
    };
  }, []);
}
