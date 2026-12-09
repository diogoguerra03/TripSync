import { duration } from '@/theme';

import type { FeedbackVariant } from './variants';

export type ToastVariant = Exclude<FeedbackVariant, 'danger'>;

export type ToastOptions = {
  title: string;
  description?: string;
  variant: ToastVariant;
  /** How long a timed toast stays, in ms. Ignored when `persistent`. */
  duration?: number;
  /** Stays until dismissed: no timer, no progress bar. */
  persistent?: boolean;
  /**
   * Stable identity. Showing a toast with the id of one that is already on screen (or waiting)
   * replaces it instead of adding a second one, so "exactly one" can be guaranteed.
   */
  id?: string;
  /**
   * What the message is about (`useToast` fills it in inside a `ToastScopeContext`), so that it can
   * be taken away when the account loses access to that.
   */
  scope?: string;
};

/** Options of the shortcuts: the variant is implied. */
export type ToastShortcutOptions = Omit<ToastOptions, 'title' | 'variant'>;

export type ToastApi = {
  /** Returns the toast's id (the given one, or a generated one). */
  show: (options: ToastOptions) => string;
  success: (title: string, options?: ToastShortcutOptions) => string;
  error: (title: string, options?: ToastShortcutOptions) => string;
  warning: (title: string, options?: ToastShortcutOptions) => string;
  info: (title: string, options?: ToastShortcutOptions) => string;
  dismiss: (id: string) => void;
  dismissAll: () => void;
  /** Removes the messages of a scope at once and refuses new ones until `restore`. */
  revoke: (scope: string) => void;
  restore: (scope: string) => void;
};

export const DEFAULT_DURATION: Record<ToastVariant, number> = {
  success: 4_500,
  info: 4_500,
  error: 6_000,
  warning: 6_000,
};

/** Toasts on screen at once; newer ones wait in the queue. */
export const MAX_VISIBLE = 3;
/** Toasts that may wait for a free slot. */
export const MAX_QUEUED = 5;
/** Length of the entrance and exit animation, in ms: the shared `normal` motion token. */
export const ANIMATION_MS = duration.normal;
