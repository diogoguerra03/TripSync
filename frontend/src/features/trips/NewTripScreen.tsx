import { router, useNavigation, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { useAlert } from '@/components/feedback';
import { ModalSheet } from '@/components/ModalSheet';

import { NewTripForm } from './NewTripForm';

/** Close, X or Cancel: one step back, or home when the page was opened directly (reload, deep link). */
function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/** The question asked before unsaved input is thrown away. */
const DISCARD = {
  variant: 'warning',
  title: 'Discard changes?',
  description: 'Your unsaved trip details will be lost.',
  cancelLabel: 'Keep editing',
  confirmLabel: 'Discard changes',
  defaultFocus: 'cancel',
} as const;

/**
 * The New trip dialog, shown over My Trips (the route is a transparent modal, see RootNavigator).
 *
 * Closing: the X, Cancel, Escape (web), a press on the backdrop, the hardware Back button and the
 * browser's Back all close it at once while nothing has been typed. Once the form is dirty each of
 * them asks "Discard changes?" first (one question at a time, defaulting to "Keep editing").
 * While the request runs none of them work, nor does a swipe; the lock is bounded because the
 * request itself has an overall deadline (`CREATE_TRIP_DEADLINE_MS` in api/trips.ts), after which
 * the form reports an unknown outcome. That state still counts as dirty: the input is still
 * there, so closing asks, and "Discard changes" leaves; "View My Trips" never asks.
 *
 * The guard is `usePreventRemove`, which only reacts to the user leaving this screen: a completed
 * creation, "View My Trips" and a confirmed discard switch it off first, and signing out (or
 * another account signing in) removes the route through the navigator's auth guard without
 * consulting it, so neither can be blocked or prompted.
 */
export function NewTripScreen() {
  const navigation = useNavigation();
  const { confirm } = useAlert();
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  // The guard is off once the screen is on its way out (created, discarded, View My Trips).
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
      const discard = await confirm(DISCARD);
      // Not after the screen has gone (signed out), and not if a request started meanwhile.
      return discard && mounted.current && !savingNow.current;
    } finally {
      asking.current = false;
    }
  }

  // The hardware/browser Back button and swipes arrive here while the guard is on.
  const disablePrevention = usePreventRemove((saving || dirty) && !leaving, ({ repeat }) => {
    if (saving) return;
    void askToDiscard().then((discard) => {
      if (!discard) return;
      setLeaving(true);
      repeat();
    });
  });

  function bypassGuard() {
    setLeaving(true);
    disablePrevention();
  }

  // X, Cancel, Escape and the backdrop.
  async function requestClose() {
    if (saving) return;
    if (dirty) {
      if (!(await askToDiscard())) return;
      bypassGuard();
    }
    leave();
  }

  return (
    <NewTripForm
      onCancel={() => void requestClose()}
      onViewTrips={() => {
        bypassGuard();
        router.dismissTo('/');
      }}
      onSavingChange={setSaving}
      onDirtyChange={setDirty}
      // Back to My Trips with a one-time notice (the id is looked up in the loaded list).
      onCreated={(trip) => {
        if (!navigation.isFocused()) return;
        setSaving(false);
        bypassGuard();
        router.dismissTo({ pathname: '/', params: { created: trip.id } });
      }}
    >
      {({ body, footer }) => (
        <ModalSheet
          title="New trip"
          subtitle="Where are you going, and when?"
          onClose={() => void requestClose()}
          closeDisabled={saving}
          footer={footer}
        >
          {body}
        </ModalSheet>
      )}
    </NewTripForm>
  );
}
