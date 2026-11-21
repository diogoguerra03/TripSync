import type { ReactNode } from 'react';

import { AlertProvider } from './AlertProvider';
import { ToastProvider } from './ToastProvider';

/**
 * Toasts and alert/confirm dialogs for the whole app. Mount it once, inside the auth provider (both
 * clear themselves when the signed-in user changes) and around the navigator.
 */
export function FeedbackProvider({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <AlertProvider>{children}</AlertProvider>
    </ToastProvider>
  );
}
