import {
  router,
  useIsFocused,
  useNavigation,
  usePathname,
  usePreventRemove,
  type Href,
} from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { useAlert } from '@/components/feedback';
import { useProtectDialog } from '@/components/tabBarLock';
import { useAuth } from '@/features/auth/AuthProvider';

/** The question asked before unsaved input is thrown away. */
export type DiscardCopy = {
  title: string;
  description: string;
  /** Replace the default "Discard changes" / "Keep editing" where the question is not about edits. */
  confirmLabel?: string;
  cancelLabel?: string;
};

const BUTTONS = {
  variant: 'warning',
  cancelLabel: 'Keep editing',
  confirmLabel: 'Discard changes',
  defaultFocus: 'cancel',
} as const;

/**
 * The "Discard changes?" guard of a form shown as a dialog route (New trip, Edit trip).
 *
 * Closing (X, Cancel, Escape, backdrop: `requestClose`) and the hardware/browser Back button
 * (`usePreventRemove`) ask first once the form is dirty, one question at a time, defaulting to
 * "Keep editing". While a request runs none of them work. The guard only reacts to the user leaving
 * this screen: once the screen is on its way out (`bypassGuard`: saved, discarded, or another
 * deliberate exit) it is off, and signing out removes the route through the navigator's auth guard
 * without consulting it.
 *
 * A dialog that lives inside a tab (`returnTo`: its own route) can also be left without being
 * removed: history or a link switches to another tab, and nothing can stop that. While it has unsaved
 * input or a running save it is then brought back to the front at once (nothing is hidden behind
 * another screen) and, when dirty, asks whether to discard: "Discard changes" completes the
 * navigation the user wanted, "Keep editing" stays. A save in progress just stays in front until it
 * ends. (Only while someone is signed in: signing out tears the route down without asking.)
 */
export function useDiscardGuard(copy: DiscardCopy, options: { returnTo?: Href } = {}) {
  const { returnTo } = options;
  const navigation = useNavigation();
  const focused = useIsFocused();
  const pathname = usePathname();
  const signedIn = useAuth().status === 'signedIn';
  const { confirm } = useAlert();
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  // The guard is off once the screen is on its way out.
  const [leaving, setLeaving] = useState(false);
  const mounted = useRef(true);
  const asking = useRef(false);
  const savingNow = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    savingNow.current = saving;
  }, [saving]);

  /** Asks about discarding; true when the user chose to. A second request while one is open is ignored. */
  async function askToDiscard() {
    if (asking.current) return false;
    asking.current = true;
    try {
      const discard = await confirm({ ...BUTTONS, ...copy });
      // Not after the screen has gone (signed out), and not if a request started meanwhile.
      return discard && mounted.current && !savingNow.current;
    } finally {
      asking.current = false;
    }
  }

  // Only a dialog of a tab that has something to protect keeps its route when the tab is left.
  useProtectDialog(returnTo !== undefined && (saving || dirty) && !leaving);

  // The tab was left some way that cannot be stopped (see above): come back, ask, and go on.
  const bringBack = useRef(false);
  useEffect(() => {
    if (focused) {
      bringBack.current = false;
      return;
    }
    if (returnTo === undefined || bringBack.current) return;
    if (!signedIn || leaving || !(saving || dirty) || !mounted.current) return;
    bringBack.current = true;
    const destination = pathname;
    router.navigate(returnTo);
    if (saving) return;
    void askToDiscard().then((discard) => {
      if (!discard) return;
      bypassGuard();
      router.navigate(destination as Href);
    });
    // `askToDiscard` and `bypassGuard` only use refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, returnTo, signedIn, leaving, saving, dirty, pathname]);

  // The hardware/browser Back button and swipes arrive here while the guard is on.
  const disablePrevention = usePreventRemove((saving || dirty) && !leaving, ({ repeat }) => {
    if (saving) return;
    void askToDiscard().then((discard) => {
      if (!discard) return;
      setLeaving(true);
      repeat();
    });
  });

  /** Switches the guard off: the screen is about to leave on purpose. */
  function bypassGuard() {
    setLeaving(true);
    disablePrevention();
  }

  /** X, Cancel, Escape and the backdrop: asks first when dirty, then runs `leave`. */
  async function requestClose(leave: () => void) {
    if (saving) return;
    if (dirty) {
      if (!(await askToDiscard())) return;
      bypassGuard();
    }
    leave();
  }

  return { navigation, saving, dirty, setSaving, setDirty, bypassGuard, requestClose };
}
