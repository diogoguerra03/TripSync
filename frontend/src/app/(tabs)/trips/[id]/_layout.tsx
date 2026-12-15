import { Stack, useLocalSearchParams } from 'expo-router';

import { TripRealtime } from '@/features/realtime/TripRealtime';

// The details page is the screen under the Edit dialog. Opening /trips/{id}/edit directly (reload,
// deep link) therefore starts with the details below the dialog, and closing it has somewhere to go.
export const unstable_settings = { anchor: 'index' };

export default function TripLayout() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  return (
    // Live updates for every page and dialog of the trip.
    <TripRealtime tripId={id ?? ''}>
      <TripPages />
    </TripRealtime>
  );
}

function TripPages() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      {/* A dialog over the details: the page stays mounted (and, on wide screens, so does the sidebar). */}
      <Stack.Screen
        name="edit"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      {/* Same kind of dialog for inviting people (owner only). */}
      <Stack.Screen
        name="invite"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      {/* Choosing the cover photograph (owner only). */}
      <Stack.Screen
        name="cover"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      {/* Adding and editing an activity, over the itinerary section of the details. */}
      <Stack.Screen
        name="activities/new"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="activities/optimize"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      {/* Suggested activities for some days, reviewed before anything is added. */}
      <Stack.Screen
        name="activities/suggest"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="activities/[activityId]"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      {/* Expenses: add, details, edit, the budget and the trip currency, over the expenses section. */}
      <Stack.Screen
        name="expenses/new"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="expenses/[expenseId]"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="expenses/edit/[expenseId]"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      {/* Payments made outside TripSync: recording one and looking at one. */}
      <Stack.Screen
        name="payments/new"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="payments/[settlementId]"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="budget"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="currency"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      {/* Checklists: a new one, renaming one and editing an item, over the checklists section. */}
      <Stack.Screen
        name="checklists/new"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="checklists/[checklistId]/index"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="checklists/[checklistId]/items/[itemId]"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      {/* Bookings: a new one and editing one, over the bookings section. */}
      <Stack.Screen
        name="bookings/new"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
      <Stack.Screen
        name="bookings/[bookingId]"
        options={{
          presentation: 'transparentModal',
          animation: 'fade',
          contentStyle: { backgroundColor: 'transparent' },
        }}
      />
    </Stack>
  );
}
