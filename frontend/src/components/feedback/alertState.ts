import type { DialogKind, AlertOptions } from './alertTypes';

export type DialogEntry = {
  key: number;
  kind: DialogKind;
  options: AlertOptions;
  /** Web: the element that had focus when the dialog was requested; focus returns to it. */
  opener: HTMLElement | null;
  /**
   * Answered: it no longer takes part in anything (not modal, not in the keyboard stack, hidden
   * from assistive technology, not clickable) and stays on screen only until its exit animation
   * is over (`remove`). The promise was settled when it started closing, not when it is gone.
   */
  closing: boolean;
};

export type AlertState = {
  sessionKey: string | null;
  /** Bumped by a session change; requests made for an earlier one never enter the state. */
  generation: number;
  dialogs: DialogEntry[];
};

export type AlertAction =
  | { type: 'open'; generation: number; entry: DialogEntry }
  | { type: 'close'; key: number }
  | { type: 'remove'; key: number }
  | { type: 'session'; key: string };

export const initialAlertState: AlertState = { sessionKey: null, generation: 0, dialogs: [] };

export function alertReducer(state: AlertState, action: AlertAction): AlertState {
  switch (action.type) {
    case 'open':
      // A request from a closure of an earlier session can never be shown, whatever the timing.
      if (action.generation !== state.generation) return state;
      if (state.dialogs.some((d) => d.key === action.entry.key)) return state;
      return { ...state, dialogs: [...state.dialogs, action.entry] };
    case 'close': {
      const entry = state.dialogs.find((d) => d.key === action.key);
      if (!entry || entry.closing) return state;
      return {
        ...state,
        dialogs: state.dialogs.map((d) => (d.key === action.key ? { ...d, closing: true } : d)),
      };
    }
    case 'remove':
      if (!state.dialogs.some((d) => d.key === action.key)) return state;
      return { ...state, dialogs: state.dialogs.filter((d) => d.key !== action.key) };
    case 'session':
      if (action.key === state.sessionKey) return state;
      return { sessionKey: action.key, generation: state.generation + 1, dialogs: [] };
  }
}

export type PendingRequest = { generation: number; resolve: (confirmed: boolean) => void };

/**
 * Answers a request. The dialog is ALWAYS closed, even when nobody is waiting for it any more (a
 * request that was already answered, dropped by a session change or an unmount): a dialog on
 * screen without a pending request would otherwise stay there for good, unable to be closed, with
 * the app behind it inert. The promise settles at most once, because the entry is taken out of
 * `pending` before it is resolved.
 */
export function settleRequest(
  pending: Map<number, PendingRequest>,
  dispatch: (action: AlertAction) => void,
  key: number,
  confirmed: boolean,
) {
  const request = pending.get(key);
  pending.delete(key);
  dispatch({ type: 'close', key });
  request?.resolve(confirmed);
}
