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
};

export type ToastState = {
  /** Bumped by a session change: closures made for an earlier generation can no longer act. */
  generation: number;
  sessionKey: string | null;
  /** On screen, oldest first (the newest is drawn last, so nothing already shown moves). */
  active: ToastItem[];
  /** Waiting for a free slot, oldest first. */
  queue: ToastItem[];
};

export type NewToast = Omit<ToastItem, 'rev' | 'leaving'>;

export type ToastAction =
  | { type: 'show'; generation: number; toast: NewToast }
  | { type: 'dismiss'; generation: number; id: string }
  | { type: 'dismissAll'; generation: number }
  | { type: 'remove'; id: string }
  | { type: 'session'; key: string };

export const initialToastState: ToastState = {
  generation: 0,
  sessionKey: null,
  active: [],
  queue: [],
};

/** Moves queued toasts into free slots. */
function promote(state: ToastState): ToastState {
  if (state.active.length >= MAX_VISIBLE || state.queue.length === 0) return state;
  const room = MAX_VISIBLE - state.active.length;
  return {
    ...state,
    active: [...state.active, ...state.queue.slice(0, room)],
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
      return { ...initialToastState, generation: state.generation + 1, sessionKey: action.key };

    case 'show': {
      if (action.generation !== state.generation) return state;
      const { toast } = action;
      const inActive = state.active.findIndex((t) => t.id === toast.id);
      if (inActive >= 0) {
        const old = state.active[inActive];
        const active = [...state.active];
        active[inActive] = { ...toast, createdAt: old.createdAt, rev: old.rev + 1, leaving: false };
        return { ...state, active };
      }
      const inQueue = state.queue.findIndex((t) => t.id === toast.id);
      if (inQueue >= 0) {
        const old = state.queue[inQueue];
        const queue = [...state.queue];
        queue[inQueue] = { ...toast, rev: old.rev + 1, leaving: false };
        return { ...state, queue };
      }
      const item: ToastItem = { ...toast, rev: 0, leaving: false };
      if (state.active.length < MAX_VISIBLE) return { ...state, active: [...state.active, item] };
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

    case 'remove': {
      if (!state.active.some((t) => t.id === action.id)) return state;
      return promote({ ...state, active: state.active.filter((t) => t.id !== action.id) });
    }
  }
}
