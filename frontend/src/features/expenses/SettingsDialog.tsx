import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';

import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import type { FinanceSummaryDto } from '@/api/finance';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { ModalSheet } from '@/components/ModalSheet';
import { useLockTabBar } from '@/components/tabBarLock';
import { useAuth } from '@/features/auth/AuthProvider';

import { leaveDialog } from './ExpenseForm';
import { useFinance } from './useFinance';

type Props = {
  title: string;
  loadingTitle: string;
  errorTitle: string;
  /** The form. `summary` follows the server; `lost`: the trip is not accessible any more. */
  children: (tripId: string, summary: FinanceSummaryDto, lost: boolean) => ReactNode;
};

/** Waits for settings read after the dialog opened, never only what was cached before. */
function Loader({ tripId, title, loadingTitle, errorTitle, children }: Props & { tripId: string }) {
  const focused = useIsFocused();
  const finance = useFinance(tripId, { enabled: focused });
  const [shown, setShown] = useState(finance.verified ? finance.data?.summary : undefined);
  if (!shown && finance.verified && finance.data) setShown(finance.data.summary);
  const summary = finance.data?.summary ?? shown;

  if (shown && summary) return children(tripId, summary, finance.unavailable);
  const close = () => {
    if (finance.unavailable) router.navigate('/');
    else leaveDialog(tripId);
  };
  return (
    <ModalSheet title={title} onClose={close}>
      {finance.unavailable ? (
        <EmptyState
          title="Trip not found"
          description={TRIP_UNAVAILABLE_MESSAGE}
          action={<Button label="Back to My Trips" onPress={close} />}
        />
      ) : finance.failed || finance.refreshFailed ? (
        <LoadError
          title={errorTitle}
          description="Check your connection and try again."
          onRetry={finance.refetch}
        />
      ) : (
        <EmptyState loading title={loadingTitle} />
      )}
    </ModalSheet>
  );
}

/** A dialog over the trip's page about its financial settings, per account and trip. */
export function SettingsDialog(props: Props) {
  useLockTabBar();
  const params = useLocalSearchParams<{ id: string }>();
  const tripId = Array.isArray(params.id) ? params.id[0] : params.id;
  const userId = useAuth().user?.id ?? null;
  return <Loader key={`${userId}:${tripId}`} tripId={tripId} {...props} />;
}
