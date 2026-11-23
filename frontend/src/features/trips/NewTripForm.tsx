import { useEffect, useRef, type ReactNode } from 'react';

import { describeError, isUncertainOutcome, UNCERTAIN_OUTCOME_MESSAGE } from '@/api/describeError';
import type { CreateTripInput, TripDto } from '@/api/trips';
import { useAuth } from '@/features/auth/AuthProvider';

import { TripForm, type TripFormNotice, type TripFormParts } from './TripForm';
import { useCreateTrip } from './useCreateTrip';

export const LOST_RESPONSE_MESSAGE = UNCERTAIN_OUTCOME_MESSAGE;
const ACCOUNT_CHANGED_MESSAGE =
  'The signed-in account changed while saving. Check My Trips before trying again.';

export type NewTripFormParts = TripFormParts;

/** Thrown inside the form when the account changed while the request was running. */
class AccountChanged extends Error {}

type NewTripFormProps = {
  onCancel: () => void;
  /**
   * Called once, when the trip was created and the user is still on this form (same account, form
   * still mounted). Not called when the user left or the account changed meanwhile.
   */
  onCreated: (trip: TripDto) => void;
  /** Offered after a lost response, so the user can check whether the trip exists. */
  onViewTrips: () => void;
  /** Reports whether a create request is running, so the screen can lock Back and the gestures. */
  onSavingChange?: (saving: boolean) => void;
  /** Reports whether anything has been typed or chosen, so the screen can guard against losing it. */
  onDirtyChange?: (dirty: boolean) => void;
  /**
   * Lets the host place the two parts of the form: the fields (with the result banner) and the
   * buttons, e.g. a scrolling body and a fixed footer. All state stays in the form.
   * Without it the form lays both out in a card.
   */
  children?: (parts: NewTripFormParts) => ReactNode;
};

function noticeFor(error: unknown): TripFormNotice {
  if (error instanceof AccountChanged) return { kind: 'lost', message: ACCOUNT_CHANGED_MESSAGE };
  // The request may have reached the server even though no usable answer came back (see
  // isUncertainOutcome): never retry on the user's behalf, one message, and a way to look first.
  if (isUncertainOutcome(error)) return { kind: 'lost', message: UNCERTAIN_OUTCOME_MESSAGE };
  return { kind: 'error', message: describeError(error) };
}

/** The "New trip" form: an empty `TripForm` that creates the trip. */
export function NewTripForm({
  onCancel,
  onCreated,
  onViewTrips,
  onSavingChange,
  onDirtyChange,
  children,
}: NewTripFormProps) {
  const createTrip = useCreateTrip();
  const userId = useAuth().user?.id ?? null;
  // Read when the request finishes, to see whether this is still the form (and account) it started in.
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

  async function create(value: CreateTripInput) {
    const startedFor = userId;
    const trip = await createTrip.mutateAsync(value);
    onSavingChange?.(false);
    // The request outlives this form if the user leaves; only a form still on screen, for the
    // account that started the request, reports the result (and so navigates).
    if (!mounted.current) return;
    if (currentUserId.current !== startedFor) throw new AccountChanged();
    onCreated(trip);
  }

  return (
    <TripForm
      submitLabel="Create trip"
      onSubmit={create}
      noticeFor={noticeFor}
      lostAction={{ label: 'View My Trips', onPress: onViewTrips }}
      onCancel={onCancel}
      onSavingChange={onSavingChange}
      onDirtyChange={onDirtyChange}
    >
      {children}
    </TripForm>
  );
}
