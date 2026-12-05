import { useContext, useEffect } from 'react';

import { ToastInternalContext } from '@/components/feedback/toastContext';

/**
 * Says `message` once through the app's lasting live region (web): text that appears together with
 * its own live semantics is often not read out.
 */
export function useAnnounce(message: string) {
  const say = useContext(ToastInternalContext)?.announce;
  useEffect(() => {
    say?.('polite', message);
  }, [say, message]);
}
