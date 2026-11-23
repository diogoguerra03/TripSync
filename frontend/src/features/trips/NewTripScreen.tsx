import { router } from 'expo-router';

import { ModalSheet } from '@/components/ModalSheet';

import { NewTripForm } from './NewTripForm';
import { useDiscardGuard } from './useDiscardGuard';

/** Close, X or Cancel: one step back, or home when the page was opened directly (reload, deep link). */
function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

const DISCARD = {
  title: 'Discard changes?',
  description: 'Your unsaved trip details will be lost.',
};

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
 * The guard is `useDiscardGuard`: a completed creation, "View My Trips" and a confirmed discard
 * switch it off first, and signing out (or another account signing in) removes the route through
 * the navigator's auth guard without consulting it, so neither can be blocked or prompted.
 */
export function NewTripScreen() {
  const { navigation, saving, setSaving, setDirty, bypassGuard, requestClose } =
    useDiscardGuard(DISCARD);

  return (
    <NewTripForm
      onCancel={() => void requestClose(leave)}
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
          onClose={() => void requestClose(leave)}
          closeDisabled={saving}
          footer={footer}
        >
          {body}
        </ModalSheet>
      )}
    </NewTripForm>
  );
}
