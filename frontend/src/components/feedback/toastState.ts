import { MAX_QUEUED, MAX_VISIBLE, type ToastVariant } from './toastTypes';

export type ToastItem = {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  /** Lifetime in ms; null when persistent. */
  duration: number | null;
  /** Bumped when a toast with the same id replaces it: restarts the timer. */
  rev: number;
  /** Dismissed; being animated out until `remove`. */
  leaving: boolean;
  /** When it was shown, to tell a fresh toast (animate in) from one that merely moved viewport. */
  createdAt: number;
  /** See `ToastOptions.scope`. */
  scope?: string;
  /**
   * The clock, which lives here and not in whichever viewport draws the toast: ms left as of
   * `since` (null when persistent). Viewports are pure renderers of it, so moving a toast from one
   * viewport to another loses neither the elapsed time nor the paused state.
   */
  remaining: number | null;
  /** When `remaining` last started to run down; null while it is paused, waiting or persistent. */
  since: number | null;
  /** The pointer is over the toast: pauses the clock. */
  hovered: boolean;
  /** Focus is inside the toast: pauses the clock. */
  focused: boolean;
};

export type ToastState = {
  /** Bumped by a session change: closures made for an earlier generation can no longer act. */
  generation: number;
  sessionKey: string | null;
  /** On screen, oldest first (the newest is drawn last, so nothing already shown moves). */
  active: ToastItem[];
  /** Waiting for a free slot, oldest first. */
  queue: ToastItem[];
  /** False while the app is in the background: every clock waits. */
  appActive: boolean;
  /** Scopes nothing may be shown for any more. */
  revoked: string[];
};

export type NewToast = Omit<
  ToastItem,
  'rev' | 'leaving' | 'remaining' | 'since' | 'hovered' | 'focused'
>;

export type ToastAction =
  | { type: 'show'; generation: number; toast: NewToast }
  | { type: 'dismiss'; generation: number; id: string }
  | { type: 'dismissAll'; generation: number }
  | { type: 'revoke'; generation: number; scope: string; now: number }
  | { type: 'restore'; generation: number; scope: string }
  /** The exit animation is over. `now` starts the clock of the toast that takes the free slot. */
  | { type: 'remove'; id: string; now: number }
  | { type: 'hold'; id: string; source: 'hover' | 'focus'; value: boolean; now: number }
  | { type: 'appActive'; active: boolean; now: number }
  | { type: 'session'; key: string };

export const initialToastState: ToastState = {
  generation: 0,
  sessionKey: null,
  active: [],
  queue: [],
  appActive: true,
  revoked: [],
};

/** Whether the clock of a toast stands still for a reason other than its own state. */
const isHeld = (t: ToastItem, appActive: boolean) => t.hovered || t.focused || !appActive;

/** Milliseconds a toast has left at `now` (null when it never expires). */
export function timeLeft(t: Pick<ToastItem, 'remaining' | 'since'>, now: number): number | null {
  if (t.remaining === null) return null;
  return Math.max(0, t.remaining - (t.since === null ? 0 : now - t.since));
}

/**
 * Brings the clock in line with the pause reasons: starts it when nothing holds it any more,
 * stops it (keeping what is left) when something does. Returns the same object when nothing
 * changes.
 */
function reconcile(t: ToastItem, appActive: boolean, now: number): ToastItem {
  if (t.remaining === null) return t;
  const running = !t.leaving && !isHeld(t, appActive);
  if (running && t.since === null) return { ...t, since: now };
  if (!running && t.since !== null) {
    return { ...t, remaining: timeLeft(t, now), since: null };
  }
  return t;
}

/** Moves queued toasts into free slots; their clocks start now. */
function promote(state: ToastState, now: number): ToastState {
  if (state.active.length >= MAX_VISIBLE || state.queue.length === 0) return state;
  const room = MAX_VISIBLE - state.active.length;
  return {
    ...state,
    active: [
      ...state.active,
      ...state.queue.slice(0, room).map((t) => reconcile(t, state.appActive, now)),
    ],
    queue: state.queue.slice(room),
  };
}

/**
 * Queue policy: at most `MAX_QUEUED` wait. When it is full the oldest waiting toast that is not
 * persistent is dropped to make room. A persistent toast is only ever lost when every waiting one
 * is persistent too (then the oldest of them goes), and a timed newcomer is refused in that case
 * rather than pushing out something the user has to act on.
 */
function enqueue(queue: ToastItem[], item: ToastItem): ToastItem[] {
  if (queue.length < MAX_QUEUED) return [...queue, item];
  const droppable = queue.findIndex((t) => t.duration !== null);
  if (droppable >= 0) return [...queue.filter((_, i) => i !== droppable), item];
  if (item.duration !== null) return queue;
  return [...queue.slice(1), item];
}

export function toastReducer(state: ToastState, action: ToastAction): ToastState {
  switch (action.type) {
    case 'session':
      if (action.key === state.sessionKey) return state;
      return {
        ...initialToastState,
        generation: state.generation + 1,
        sessionKey: action.key,
        appActive: state.appActive,
      };

    case 'show': {
      if (action.generation !== state.generation) return state;
      const { toast } = action;
      if (toast.scope !== undefined && state.revoked.includes(toast.scope)) return state;
      const inActive = state.active.findIndex((t) => t.id === toast.id);
      if (inActive >= 0) {
        // Replaced in place: a full lifetime again (hover and focus carry on, they are the user's).
        const old = state.active[inActive];
        const active = [...state.active];
        active[inActive] = reconcile(
          {
            ...toast,
            createdAt: old.createdAt,
            rev: old.rev + 1,
            leaving: false,
            remaining: toast.duration,
            since: null,
            hovered: old.hovered,
            focused: old.focused,
          },
          state.appActive,
          toast.createdAt,
        );
        return { ...state, active };
      }
      const inQueue = state.queue.findIndex((t) => t.id === toast.id);
      if (inQueue >= 0) {
        const old = state.queue[inQueue];
        const queue = [...state.queue];
        queue[inQueue] = {
          ...toast,
          rev: old.rev + 1,
          leaving: false,
          remaining: toast.duration,
          since: null,
          hovered: false,
          focused: false,
        };
        return { ...state, queue };
      }
      // A waiting toast has a clock that does not run; it starts when the toast gets a slot.
      const item: ToastItem = {
        ...toast,
        rev: 0,
        leaving: false,
        remaining: toast.duration,
        since: null,
        hovered: false,
        focused: false,
      };
      if (state.active.length < MAX_VISIBLE) {
        return {
          ...state,
          active: [...state.active, reconcile(item, state.appActive, toast.createdAt)],
        };
      }
      return { ...state, queue: enqueue(state.queue, item) };
    }

    case 'dismiss': {
      if (action.generation !== state.generation) return state;
      if (state.queue.some((t) => t.id === action.id)) {
        return { ...state, queue: state.queue.filter((t) => t.id !== action.id) };
      }
      if (!state.active.some((t) => t.id === action.id && !t.leaving)) return state;
      return {
        ...state,
        active: state.active.map((t) => (t.id === action.id ? { ...t, leaving: true } : t)),
      };
    }

    case 'dismissAll': {
      if (action.generation !== state.generation) return state;
      if (state.active.length === 0 && state.queue.length === 0) return state;
      return {
        ...state,
        active: state.active.map((t) => ({ ...t, leaving: true })),
        queue: [],
      };
    }

    case 'revoke': {
      if (action.generation !== state.generation) return state;
      // No exit animation: the text must not stay on screen.
      const keep = (t: ToastItem) => t.scope !== action.scope;
      return promote(
        {
          ...state,
          revoked: [...state.revoked.filter((s) => s !== action.scope), action.scope],
          active: state.active.filter(keep),
          queue: state.queue.filter(keep),
        },
        action.now,
      );
    }

    case 'restore': {
      if (action.generation !== state.generation) return state;
      if (!state.revoked.includes(action.scope)) return state;
      return { ...state, revoked: state.revoked.filter((s) => s !== action.scope) };
    }

    case 'remove': {
      if (!state.active.some((t) => t.id === action.id)) return state;
      return promote(
        { ...state, active: state.active.filter((t) => t.id !== action.id) },
        action.now,
      );
    }

    case 'hold': {
      const index = state.active.findIndex((t) => t.id === action.id);
      if (index < 0) return state;
      const old = state.active[index];
      const flag = action.source === 'hover' ? 'hovered' : 'focused';
      if (old[flag] === action.value) return state;
      const active = [...state.active];
      active[index] = reconcile({ ...old, [flag]: action.value }, state.appActive, action.now);
      return { ...state, active };
    }

    case 'appActive': {
      if (action.active === state.appActive) return state;
      return {
        ...state,
        appActive: action.active,
        active: state.active.map((t) => reconcile(t, action.active, action.now)),
      };
    }
  }
}
