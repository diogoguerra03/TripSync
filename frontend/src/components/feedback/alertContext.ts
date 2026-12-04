import { createContext, useContext, useMemo } from 'react';

import type { AlertApi } from './alertTypes';
import { ToastScopeContext } from './toastContext';

export const AlertContext = createContext<AlertApi | null>(null);

/**
 * Shows alert and confirmation dialogs. Must be used inside `FeedbackProvider`.
 *
 * `await confirm({ ... })` is true only when the user pressed the confirm button. Anything else,
 * including the dialog being closed because the user signed out, gives false.
 */
export function useAlert(): AlertApi {
  const api = useContext(AlertContext);
  if (!api) throw new Error('useAlert must be used within an AlertProvider');
  const scope = useContext(ToastScopeContext);
  return useMemo(
    () =>
      scope === undefined
        ? api
        : {
            ...api,
            alert: (options) => api.alert({ scope, ...options }),
            confirm: (options) => api.confirm({ scope, ...options }),
          },
    [api, scope],
  );
}
