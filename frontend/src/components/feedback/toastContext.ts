import { createContext, useContext, useMemo } from 'react';

import type { ToastItem } from './toastState';
import type { ToastApi, ToastShortcutOptions, ToastVariant } from './toastTypes';

export const ToastContext = createContext<ToastApi | null>(null);

/** What the toasts shown from within are about (a trip), see `ToastOptions.scope`. */
export const ToastScopeContext = createContext<string | undefined>(undefined);

/** What the viewports need; not part of the public API. */
export type ToastInternal = {
  toasts: ToastItem[];
  /** Starts the exit animation of a toast (it is removed once that is over, by the provider). */
  dismiss: (id: string) => void;
  /** The pointer or focus entered or left a toast: the clock, which the provider owns, follows. */
  hold: (id: string, source: 'hover' | 'focus', value: boolean) => void;
  /**
   * A viewport announces that it is mounted; the one registered last owns the toasts (draws them)
   * until it unmounts, then the one before it does. Returns the way to unregister. Called in a
   * layout effect, so hand-offs happen before anything is painted.
   */
  registerViewport: (id: string, placement: 'root' | 'modal') => () => void;
  /** The viewport that draws the toasts right now (null while none has registered). */
  owner: string | null;
  /** Web: the text of the persistent live regions (see `LiveRegions`). */
  live: { polite: string; assertive: string };
  /** Web: puts a message in those regions (for a message that is not a toast, see `Banner`). */
  announce: (priority: 'polite' | 'assertive', text: string) => void;
};

export const ToastInternalContext = createContext<ToastInternal | null>(null);

/**
 * Shows toasts: short messages that appear over the screen, stack, and go away by themselves.
 * Must be used inside `FeedbackProvider`.
 */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used within a ToastProvider');
  const scope = useContext(ToastScopeContext);
  return useMemo(() => (scope === undefined ? api : scoped(api, scope)), [api, scope]);
}

function scoped(api: ToastApi, scope: string): ToastApi {
  const shortcut = (variant: ToastVariant) => (title: string, options?: ToastShortcutOptions) =>
    api.show({ scope, ...options, title, variant });
  return {
    ...api,
    show: (options) => api.show({ scope, ...options }),
    success: shortcut('success'),
    error: shortcut('error'),
    warning: shortcut('warning'),
    info: shortcut('info'),
  };
}
