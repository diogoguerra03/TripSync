import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';

import { useLive } from './liveContext';

export const RECONNECTING_MESSAGE = 'Reconnecting live updates...';
export const PAUSED_MESSAGE =
  'Live updates are paused. Changes by others may take a while to appear.';

/** Nothing while healthy. Each state is announced once, when it begins. */
export function LiveNotice() {
  const { status, refresh } = useLive();
  if (status === 'reconnecting') {
    return (
      <Banner
        key={status}
        tone="info"
        icon="sync-outline"
        message={RECONNECTING_MESSAGE}
        announce
      />
    );
  }
  if (status === 'paused') {
    return (
      <Banner
        key={status}
        tone="warning"
        icon="cloud-offline-outline"
        message={PAUSED_MESSAGE}
        compact
        announce
        action={<Button label="Refresh" variant="secondary" onPress={refresh} />}
      />
    );
  }
  return null;
}
