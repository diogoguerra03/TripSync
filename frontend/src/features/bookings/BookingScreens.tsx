import { useIsFocused } from 'expo-router';
import { useState } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { useCoverTabBar, useLockTabBar } from '@/components/tabBarLock';
import { useAuth } from '@/features/auth/AuthProvider';

import { BookingForm } from './BookingForm';
import { DialogMessage, useDialogParams, useForgetWhenLost } from './DialogShell';
import { useBookings } from './useBookings';

function NewBooking({ tripId, userId }: { tripId: string; userId: string | null }) {
  const focused = useIsFocused();
  const [writeLost, setWriteLost] = useState(false);
  const result = useBookings(tripId, { enabled: focused && !writeLost });
  const lost = writeLost || result.unavailable;
  useForgetWhenLost(tripId, userId, lost);
  if (lost) return <DialogMessage title="New booking" tripId={tripId} lost />;
  // The form does not wait for the read: only the limit uses it.
  return (
    <BookingForm
      mode="new"
      tripId={tripId}
      count={result.bookings?.length}
      onLost={() => setWriteLost(true)}
    />
  );
}

/** The "New booking" dialog, over the trip's page. Nothing typed carries to another account. */
export function NewBookingScreen() {
  useLockTabBar();
  useCoverTabBar();
  const { tripId } = useDialogParams();
  const userId = useAuth().user?.id ?? null;
  return <NewBooking key={`${userId}:${tripId}`} tripId={tripId} userId={userId} />;
}

function EditBooking({
  tripId,
  bookingId,
  userId,
}: {
  tripId: string;
  bookingId: string;
  userId: string | null;
}) {
  const focused = useIsFocused();
  const [writeLost, setWriteLost] = useState(false);
  const result = useBookings(tripId, { enabled: focused && !writeLost });
  const lost = writeLost || result.unavailable;
  useForgetWhenLost(tripId, userId, lost);
  const current = result.bookings?.find((b) => b.id === bookingId);
  const [shown, setShown] = useState(current);
  if (!shown && current) setShown(current);

  if (lost) return <DialogMessage title="Edit booking" tripId={tripId} lost />;
  if (shown) {
    return (
      <BookingForm
        mode="edit"
        tripId={tripId}
        first={shown}
        latest={current}
        gone={result.verified && !current}
        onLost={() => setWriteLost(true)}
      />
    );
  }
  return (
    <DialogMessage title="Edit booking" tripId={tripId} lost={false}>
      {result.verified ? (
        <EmptyState
          title="Booking not found"
          description="It may have been deleted by another member."
        />
      ) : result.failed || result.refreshFailed ? (
        <LoadError
          title="Could not load this booking"
          description="Check your connection and try again."
          onRetry={result.refetch}
        />
      ) : (
        <EmptyState loading title="Loading booking" />
      )}
    </DialogMessage>
  );
}

/** The "Edit booking" dialog. Typed changes are kept when someone else saves first. */
export function EditBookingScreen() {
  useLockTabBar();
  useCoverTabBar();
  const { tripId, bookingId } = useDialogParams();
  const userId = useAuth().user?.id ?? null;
  return (
    <EditBooking
      key={`${userId}:${tripId}:${bookingId}`}
      tripId={tripId}
      bookingId={bookingId}
      userId={userId}
    />
  );
}
