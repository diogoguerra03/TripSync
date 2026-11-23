import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ApiError } from '@/api/client';
import {
  describeUpdateError,
  isTripUnavailable,
  isUncertainOutcome,
  TRIP_INACCESSIBLE_MESSAGE,
  TRIP_UNAVAILABLE_MESSAGE,
  UPDATE_UNCERTAIN_MESSAGE,
} from '@/api/describeError';
import type { CreateTripInput, TripDto, UpdateTripInput } from '@/api/trips';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/feedback';
import { ModalSheet } from '@/components/ModalSheet';
import { useLockTabBar } from '@/components/tabBarLock';
import { useAuth } from '@/features/auth/AuthProvider';
import { spacing } from '@/theme';

import { buildUpdate, tripToFormInitial } from './buildUpdate';
import { TripForm, type TripFormNotice } from './TripForm';
import { useDiscardGuard } from './useDiscardGuard';
import { useTrip, type TripResult } from './useTrip';
import { useUpdateTrip } from './useUpdateTrip';

const DISCARD = {
  title: 'Discard changes?',
  description: 'Your unsaved changes to this trip will be lost.',
};
const ACCOUNT_CHANGED_MESSAGE = 'The signed-in account changed while saving. Reload the trip.';
const NOT_SAVED_MESSAGE = 'Those changes are not on the server. You can save again.';
const RELOAD_FAILED_MESSAGE = "We couldn't reload the trip. Check your connection and try again.";
const VERIFY_FAILED_MESSAGE =
  "We couldn't check for the latest version of this trip, so saving is off. Check your connection and retry.";

class AccountChanged extends Error {}

const detailsHref = (id: string) => `/trips/${encodeURIComponent(id)}` as const;
const editHref = (id: string) => `/trips/${encodeURIComponent(id)}/edit` as const;

/** Back to the trip, or to its page when the dialog was opened directly (reload, deep link). */
function backToDetails(id: string) {
  if (router.canGoBack()) router.back();
  else router.replace(detailsHref(id));
}

/** True when every value the PATCH sent is what the server has now. */
function matches(server: TripDto, sent: UpdateTripInput): boolean {
  return (Object.keys(sent) as (keyof UpdateTripInput)[]).every(
    (key) => (server[key] ?? null) === (sent[key] ?? null),
  );
}

function noticeFor(error: unknown): TripFormNotice {
  if (error instanceof AccountChanged) return { kind: 'error', message: ACCOUNT_CHANGED_MESSAGE };
  // The PATCH may have been applied even though no usable answer came back: keep the edits, say
  // so, and offer a way to look (a GET) before anything is sent again.
  if (isUncertainOutcome(error)) return { kind: 'lost', message: UPDATE_UNCERTAIN_MESSAGE };
  return { kind: 'error', message: describeUpdateError(error) };
}

/**
 * The form, for a trip that has been loaded.
 *
 * It renders at once from `first`, the trip as it was when the dialog opened (usually a copy from
 * the cache), and starts out with that as the baseline of "modified". But saving stays off until
 * `live` says a read of the trip from the server completed after the dialog opened (`verified`;
 * see `TripResult`): only then is a save based on what the server holds. When that answer arrives it becomes the new baseline for
 * every field the user has not touched, and typed fields keep their text (see `TripForm.latest`).
 * `buildUpdate` diffs against that verified trip, so only the user's own changes are sent.
 *
 * Verification is a point in time: the PATCH is last-write-wins, so a change made elsewhere after
 * it can still be overwritten by a field the user edited. There is no optimistic locking, and the
 * API has none to offer.
 *
 * Once shown, the form stays whatever the query does afterwards (a failed refresh, a 404): losing
 * the user's typing would be worse than any stale value. A 404 turns Save off and says why.
 */
function EditTripForm({ first, live }: { first: TripDto; live: TripResult }) {
  const [initial] = useState(() => tripToFormInitial(first));
  const id = first.id;
  const verifiedTrip = live.verified ? live.trip : undefined;
  const latest = useMemo(
    () => (verifiedTrip ? tripToFormInitial(verifiedTrip) : undefined),
    [verifiedTrip],
  );
  const toast = useToast();
  const userId = useAuth().user?.id ?? null;
  const { mutateAsync, reload } = useUpdateTrip(id);
  const guard = useDiscardGuard(DISCARD, { returnTo: editHref(id) });
  const attempted = useRef<UpdateTripInput | null>(null);
  const inaccessible = useRef(false);
  const mounted = useRef(true);
  const currentUserId = useRef(userId);
  useEffect(() => {
    currentUserId.current = userId;
  }, [userId]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function finishSaved(name: string) {
    guard.bypassGuard();
    // Normally this dialog is the screen being looked at. If it is not (it was left some other
    // way while the request ran) it is still taken off the stack: no hidden dialog is left behind.
    if (guard.navigation.isFocused()) backToDetails(id);
    else if (guard.navigation.canGoBack()) guard.navigation.goBack();
    toast.success('Trip updated', { description: name, id: `trip-updated:${id}` });
  }

  async function save(value: CreateTripInput) {
    if (!verifiedTrip) return; // The form does not submit before the trip was verified.
    const update = buildUpdate(verifiedTrip, value);
    if (!update) {
      // Only whitespace or the like differed: nothing to send.
      guard.bypassGuard();
      backToDetails(id);
      return;
    }
    attempted.current = update;
    const startedFor = userId;
    let saved: TripDto;
    try {
      saved = await mutateAsync(update);
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'http' && error.status === 404) {
        inaccessible.current = true;
      }
      throw error;
    }
    guard.setSaving(false);
    // The request outlives this dialog if the user leaves; only a dialog still on screen, for the
    // account that started the request, reports the result (and so navigates).
    if (!mounted.current) return;
    if (currentUserId.current !== startedFor) throw new AccountChanged();
    finishSaved(saved.name);
  }

  /** "Reload trip": one GET. Never assumes the save worked; only the server's answer decides. */
  async function reloadTrip(): Promise<TripFormNotice | void> {
    try {
      const server = await reload();
      if (!mounted.current) return;
      if (attempted.current && matches(server, attempted.current)) {
        finishSaved(server.name);
        return;
      }
      return { kind: 'error', message: NOT_SAVED_MESSAGE };
    } catch (error) {
      if (isTripUnavailable(error)) {
        inaccessible.current = true;
        return { kind: 'error', message: TRIP_INACCESSIBLE_MESSAGE };
      }
      return { kind: 'lost', message: RELOAD_FAILED_MESSAGE };
    }
  }

  const close = () =>
    void guard.requestClose(() => {
      if (inaccessible.current || live.unavailable) router.navigate('/');
      else backToDetails(id);
    });

  let status = null;
  if (live.unavailable) {
    status = (
      <>
        <Banner tone="error" message={TRIP_INACCESSIBLE_MESSAGE} />
        <Button label="Back to My Trips" variant="secondary" onPress={close} />
      </>
    );
  } else if (!live.verified && live.refreshFailed) {
    status = (
      <>
        <Banner tone="error" message={VERIFY_FAILED_MESSAGE} />
        <Button label="Retry" variant="secondary" onPress={live.refetch} />
      </>
    );
  } else if (!live.verified) {
    status = <Banner tone="info" message="Checking for the latest version of this trip..." />;
  }

  return (
    <TripForm
      initial={initial}
      latest={latest}
      submitBlocked={!verifiedTrip}
      submitLabel="Save changes"
      requireDirty
      onSubmit={save}
      noticeFor={noticeFor}
      lostAction={{ label: 'Reload trip', onPress: reloadTrip }}
      onCancel={close}
      onSavingChange={guard.setSaving}
      onDirtyChange={guard.setDirty}
    >
      {({ body, footer }) => (
        <ModalSheet
          title="Edit trip"
          subtitle="Change anything, then save."
          onClose={close}
          closeDisabled={guard.saving}
          footer={footer}
        >
          <View style={styles.stack}>
            {status}
            {body}
          </View>
        </ModalSheet>
      )}
    </TripForm>
  );
}

/** Closes a dialog that has nothing to edit: back to the page behind it, or home. */
function closeEmpty(id: string, unavailable: boolean) {
  if (unavailable) router.navigate('/');
  else backToDetails(id);
}

/**
 * The Edit trip dialog, shown over the trip's details (the route is a transparent modal in the
 * trip's own stack). While it is open the tab bar is locked: it is a blocking dialog, and a tab
 * switched behind it would hide a form that may hold unsaved input or a running save. It waits for
 * the trip, then shows `EditTripForm`.
 */
export function EditTripScreen() {
  useLockTabBar();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  return <EditTripLoader key={id} id={id} />;
}

function EditTripLoader({ id }: { id: string }) {
  const focused = useIsFocused();
  // `verify`: the cached trip may be shown at once, but is always read again from the server.
  const result = useTrip(id, { verify: true, enabled: focused });
  const [shown, setShown] = useState<TripDto | undefined>(result.trip);
  if (!shown && result.trip) setShown(result.trip);

  if (shown) return <EditTripForm first={shown} live={result} />;

  let content;
  if (result.unavailable) {
    content = (
      <EmptyState
        title="Trip not found"
        description={TRIP_UNAVAILABLE_MESSAGE}
        action={<Button label="Back to My Trips" onPress={() => closeEmpty(id, true)} />}
      />
    );
  } else if (result.error) {
    content = (
      <EmptyState
        title="Could not load this trip"
        description="Check your connection and try again."
        action={
          <View style={styles.actions}>
            <Button label="Try again" variant="secondary" onPress={result.refetch} />
            <Button
              label="Back to My Trips"
              variant="secondary"
              onPress={() => closeEmpty(id, true)}
            />
          </View>
        }
      />
    );
  } else {
    content = <EmptyState loading title="Loading trip" />;
  }

  return (
    <ModalSheet title="Edit trip" onClose={() => closeEmpty(id, result.unavailable)}>
      {content}
    </ModalSheet>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.lg },
  actions: { gap: spacing.md, alignSelf: 'stretch' },
});
