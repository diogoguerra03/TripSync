import type { FeedbackVariant } from './variants';

export type AlertOptions = {
  variant: FeedbackVariant;
  title: string;
  description?: string;
  /** Default: "OK" for `alert`, "Confirm" for `confirm`. */
  confirmLabel?: string;
  /** Default: "Cancel". Only `confirm` has a cancel button. */
  cancelLabel?: string;
  /**
   * The button that has focus when the dialog opens. Default: the safe one (cancel) for `danger`
   * and `warning` confirmations, the confirm button otherwise.
   */
  defaultFocus?: 'confirm' | 'cancel';
  /** Whether Escape, a press on the backdrop and the Android Back button close it. Default true. */
  dismissible?: boolean;
  /** What is being asked about, as `ToastOptions.scope`; `useAlert` fills it in. */
  scope?: string;
};

export type AlertApi = {
  /** Shows a message with one button. Resolves when it is closed. */
  alert: (options: AlertOptions) => Promise<void>;
  /**
   * Asks a question. Resolves true on confirm; false on cancel, Escape, the backdrop, the Android
   * Back button, and when the dialog is closed for another reason (the user signed out, the
   * provider unmounted).
   */
  confirm: (options: AlertOptions) => Promise<boolean>;
  /** Closes the open dialogs of a scope, answered "no": what was asked about is not there. */
  dismissScope: (scope: string) => void;
};

/** Dialogs that can be open at once, one on top of the other. A request beyond it resolves false. */
export const MAX_DEPTH = 4;

export type DialogKind = 'alert' | 'confirm';

/** Which button starts with focus. */
export function initialFocusOf(kind: DialogKind, options: AlertOptions): 'confirm' | 'cancel' {
  if (kind === 'alert') return 'confirm';
  if (options.defaultFocus) return options.defaultFocus;
  return options.variant === 'danger' || options.variant === 'warning' ? 'cancel' : 'confirm';
}
