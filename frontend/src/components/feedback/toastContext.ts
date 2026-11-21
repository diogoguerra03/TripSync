import { createContext, useContext, type MutableRefObject } from 'react';

import type { ToastItem } from './toastState';
import type { ToastApi } from './toastTypes';

export const ToastContext = createContext<ToastApi | null>(null);

/** What the viewport needs; not part of the public API. */
export type ToastInternal = {
  toasts: ToastItem[];
  /** Starts the exit animation of a toast (it is removed once that is over). */
  expire: (id: string) => void;
  /** Takes a toast that has finished leaving off the screen. */
  remove: (id: string) => void;
  /** Time left per toast, kept so a toast that moves to another viewport does not start over. */
  timing: MutableRefObject<Map<string, { rev: number; remaining: number }>>;
  /** How many viewports inside modals are mounted; while any is, the root one stays empty. */
  modalHosts: number;
  registerModalHost: () => () => void;
};

export const ToastInternalContext = createContext<ToastInternal | null>(null);

/**
 * Shows toasts: short messages that appear over the screen, stack, and go away by themselves.
 * Must be used inside `FeedbackProvider`.
 */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used within a ToastProvider');
  return api;
}
