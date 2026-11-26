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
import { isTripOwner } from './mapTrip';
import { TripForm, type TripFormNotice } from './TripForm';
import { useDiscardGuard } from './useDiscardGuard';
import { useTrip, type TripResult } from './useTrip';
import { useUpdateTrip } from './useUpdateTrip';

const DISCARD = {
  title: 'Discard changes?',
  description: 'Your unsaved changes to this trip will be lost.',
};
const OWNER_ONLY_TITLE = 'Only the owner can edit this trip';
const OWNER_ONLY_DESCRIPTION = 'Your role on this trip may have changed.';
const OWNER_LOST_MESSAGE =
  "Only the owner can edit this trip, so these changes can't be saved. Your role may have changed.";
const NOT_SAVED_MESSAGE = 'Those changes are not on the server. You can save again.';
/** For someone who is not the owner any more: the banner above says why they cannot save. */
const NOT_SAVED_NOT_OWNER_MESSAGE = 'Those changes are not on the server.';
const RELOAD_FAILED_MESSAGE = "We couldn't reload the trip. Check your connection and try again.";
const VERIFY_FAILED_MESSAGE =
  "We couldn't check for the latest version of this trip, so saving is off. Check your connection and retry.";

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
 *
 * Only the owner edits (cosmetic: the server decides). The role is the one in `live`, never the one
 * in `first`. If a read says this account is not the owner any more, a form nothing was typed in is
 * replaced by the explanation; a typed one, or one that has sent a save (its outcome must stay
 * readable), stays with Save off.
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
  const [sent, setSent] = useState(false);
  const notOwner = live.trip !== undefined && !isTripOwner(live.trip, userId);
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
    // The form does not submit before the trip was verified, nor for anyone but its owner.
    if (!verifiedTrip || notOwner) return;
    const update = buildUpdate(verifiedTrip, value);
    if (!update) {
      // Only whitespace or the like differed: nothing to send.
      guard.bypassGuard();
      backToDetails(id);
      return;
    }
    attempted.current = update;
    setSent(true);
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
    // The request outlives this dialog if the user leaves, or if the account changes (the dialog is
    // rebuilt for the new one): only a dialog still on screen reports the result (and so navigates).
    if (!mounted.current) return;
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
      const message = isTripOwner(server, userId) ? NOT_SAVED_MESSAGE : NOT_SAVED_NOT_OWNER_MESSAGE;
      return { kind: 'error', message };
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
  } else if (notOwner) {
    status = <Banner tone="error" message={OWNER_LOST_MESSAGE} />;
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

  if (notOwner && !live.unavailable && !sent && !guard.dirty && !guard.saving) {
    return (
      <ModalSheet title="Edit trip" onClose={close}>
        <OwnerOnly onClose={close} />
      </ModalSheet>
    );
  }

  return (
    <TripForm
      initial={initial}
      latest={latest}
      submitBlocked={!verifiedTrip || notOwner}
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

function OwnerOnly({ onClose }: { onClose: () => void }) {
  return (
    <EmptyState
      title={OWNER_ONLY_TITLE}
      description={OWNER_ONLY_DESCRIPTION}
      action={<Button label="Close" onPress={onClose} />}
    />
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
 * the trip, then shows its owner `EditTripForm`; anyone else is told so (also on a direct link).
 */
export function EditTripScreen() {
  useLockTabBar();
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const userId = useAuth().user?.id ?? null;
  // Keyed by account too: nothing loaded or typed carries over to another user.
  return <EditTripLoader key={`${userId}:${id}`} id={id} />;
}

function EditTripLoader({ id }: { id: string }) {
  const focused = useIsFocused();
  // `verify`: the cached trip may be shown at once, but is always read again from the server.
  const result = useTrip(id, { verify: true, enabled: focused });
  const userId = useAuth().user?.id ?? null;
  // A saved copy that says "owner" shows the form at once (Save waits for the server). One that says
  // otherwise proves nothing either way: it is the server's answer that refuses.
  const owned = result.trip && isTripOwner(result.trip, userId) ? result.trip : undefined;
  const [shown, setShown] = useState<TripDto | undefined>(owned);
  if (!shown && owned) setShown(owned);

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
  } else if (result.verified && result.trip) {
    content = <OwnerOnly onClose={() => closeEmpty(id, false)} />;
  } else if (result.error || result.refreshFailed) {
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
