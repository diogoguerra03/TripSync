import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';

import { ToastContext, ToastInternalContext, type ToastInternal } from './toastContext';
import { initialToastState, timeLeft, toastReducer, type ToastAction } from './toastState';
import {
  ANIMATION_MS,
  DEFAULT_DURATION,
  type ToastApi,
  type ToastOptions,
  type ToastShortcutOptions,
  type ToastVariant,
} from './toastTypes';
import { ToastViewport } from './ToastViewport';
import { useLiveAnnouncer } from './useLiveAnnouncer';
import { useSessionKey } from './useSessionKey';

/** Source of ids for toasts that did not bring one. */
let lastGeneratedId = 0;

/** The `useToast()` object of one generation: its actions are ignored once the generation is over. */
function makeApi(dispatch: Dispatch<ToastAction>, generation: number): ToastApi {
  const show = (options: ToastOptions) => {
    const id = options.id ?? `toast-${++lastGeneratedId}`;
    const persistent = options.persistent === true;
    dispatch({
      type: 'show',
      generation,
      toast: {
        id,
        title: options.title,
        description: options.description,
        variant: options.variant,
        duration: persistent ? null : (options.duration ?? DEFAULT_DURATION[options.variant]),
        createdAt: Date.now(),
        scope: options.scope,
      },
    });
    return id;
  };
  const shortcut = (variant: ToastVariant) => (title: string, options?: ToastShortcutOptions) =>
    show({ ...options, title, variant });
  return {
    show,
    success: shortcut('success'),
    error: shortcut('error'),
    warning: shortcut('warning'),
    info: shortcut('info'),
    dismiss: (id) => dispatch({ type: 'dismiss', generation, id }),
    dismissAll: () => dispatch({ type: 'dismissAll', generation }),
    revoke: (scope) => dispatch({ type: 'revoke', generation, scope, now: Date.now() }),
    restore: (scope) => dispatch({ type: 'restore', generation, scope }),
  };
}

type Registered = { id: string; placement: 'root' | 'modal' };

/**
 * Owns the toasts: what is on screen, what waits for a free slot, the API to add and dismiss
 * them, and everything that happens to them over time. Mounted once, inside the auth provider.
 *
 * - The clocks (when a toast expires, whether it is paused, how much time it has left) live in the
 *   state (see `toastState`), and this provider runs the timers: one expiry timer per running
 *   toast, one removal timer per toast that is leaving. The viewports only draw what the state
 *   says, so switching viewport (root to a native modal and back) restarts nothing, duplicates
 *   nothing and loses neither elapsed time nor a pause.
 * - Exactly one viewport draws the toasts at a time (`registerViewport`), and announcements come
 *   from here, not from a viewport: native screen readers get `announceForAccessibility`, and on
 *   the web the text is written into the persistent live regions (see `useLiveAnnouncer`), once
 *   per toast id and content, however often anything renders.
 * - Toasts can carry user-specific text (a trip's name), so they never outlive the session that
 *   showed them: when the signed-in user changes, or signs out, everything is cleared and the
 *   generation advances. The `useToast()` object is made per generation, so a closure that kept
 *   the previous one (an answer arriving late for the old user) can no longer show or dismiss
 *   anything, and what was waiting to be announced is forgotten.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const sessionKey = useSessionKey();
  const [state, dispatch] = useReducer(toastReducer, initialToastState);
  // Settled during render: children of the new session never see the old session's toasts.
  if (state.sessionKey !== sessionKey) dispatch({ type: 'session', key: sessionKey });

  const { generation } = state;

  // The app in the background pauses every clock.
  useEffect(() => {
    const sync = (appState: string) =>
      dispatch({ type: 'appActive', active: appState !== 'background', now: Date.now() });
    sync(AppState.currentState ?? 'active');
    const subscription = AppState.addEventListener('change', sync);
    return () => subscription?.remove();
  }, []);

  // Expiry: one timer per running toast, derived from the stored clock (so rescheduling it, which
  // happens whenever the list changes, never moves the moment a toast expires).
  useEffect(() => {
    const timers = state.active.flatMap((toast) => {
      if (toast.leaving || toast.since === null) return [];
      const left = timeLeft(toast, Date.now()) ?? 0;
      return [setTimeout(() => dispatch({ type: 'dismiss', generation, id: toast.id }), left)];
    });
    return () => timers.forEach(clearTimeout);
  }, [state.active, generation]);

  // Removal: once a toast has been leaving for the length of the exit animation. Started once per
  // toast (a map, not a timer per render: a busy list must not keep postponing it).
  const removals = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = removals.current;
    const leaving = new Set(state.active.filter((t) => t.leaving).map((t) => t.id));
    leaving.forEach((id) => {
      if (timers.has(id)) return;
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          dispatch({ type: 'remove', id, now: Date.now() });
        }, ANIMATION_MS),
      );
    });
    timers.forEach((timer, id) => {
      if (leaving.has(id)) return;
      clearTimeout(timer); // brought back (replaced), or cleared by a new session
      timers.delete(id);
    });
  }, [state.active]);
  useEffect(() => {
    const timers = removals.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  // Announcements: once per toast id and content. (A toast replaced by an identical one, a rerender
  // and StrictMode's second effect run are not read out again; the same id shown again after it
  // left is.)
  const { texts: liveTexts, announce, reset } = useLiveAnnouncer();
  const api = useMemo(() => {
    const made = makeApi(dispatch, generation);
    return {
      ...made,
      // What is still waiting to be read out may name what was lost.
      revoke: (scope: string) => {
        reset();
        made.revoke(scope);
      },
    };
  }, [generation, reset]);
  const announced = useRef(new Map<string, string>());
  const seenGeneration = useRef(generation);
  useEffect(() => {
    if (seenGeneration.current === generation) return;
    seenGeneration.current = generation;
    announced.current.clear();
    reset();
  }, [generation, reset]);
  useEffect(() => {
    const present = new Set(state.active.map((t) => t.id));
    announced.current.forEach((_, id) => {
      if (!present.has(id)) announced.current.delete(id);
    });
    for (const toast of state.active) {
      if (toast.leaving) continue;
      const text = toast.description ? `${toast.title}. ${toast.description}` : toast.title;
      const signature = `${toast.variant}|${text}`;
      if (announced.current.get(toast.id) === signature) continue;
      announced.current.set(toast.id, signature);
      if (Platform.OS === 'web') announce(toast.variant === 'error' ? 'assertive' : 'polite', text);
      else AccessibilityInfo.announceForAccessibility(text);
    }
  }, [state.active, announce]);

  // Viewports: modal ones (inside a native modal, which covers the root overlay) outrank the root
  // one; among equals the latest registered wins. Deterministic, whatever order they mount in.
  const viewports = useRef<Registered[]>([]);
  const [owner, setOwner] = useState<string | null>(null);
  const registerViewport = useCallback((id: string, placement: Registered['placement']) => {
    const pick = () => {
      const all = [...viewports.current].reverse(); // latest first
      return (all.find((v) => v.placement === 'modal') ?? all[0])?.id ?? null;
    };
    viewports.current = [...viewports.current.filter((v) => v.id !== id), { id, placement }];
    setOwner(pick());
    return () => {
      viewports.current = viewports.current.filter((v) => v.id !== id);
      setOwner(pick());
    };
  }, []);

  const dismiss = useCallback(
    (id: string) => dispatch({ type: 'dismiss', generation, id }),
    [generation],
  );
  const hold = useCallback(
    (id: string, source: 'hover' | 'focus', value: boolean) =>
      dispatch({ type: 'hold', id, source, value, now: Date.now() }),
    [],
  );

  const internal = useMemo<ToastInternal>(
    () => ({
      toasts: state.active,
      dismiss,
      hold,
      registerViewport,
      owner,
      live: liveTexts,
      announce,
    }),
    [state.active, dismiss, hold, registerViewport, owner, liveTexts, announce],
  );

  return (
    <ToastContext.Provider value={api}>
      <ToastInternalContext.Provider value={internal}>
        {children}
        <ToastViewport placement="root" />
      </ToastInternalContext.Provider>
    </ToastContext.Provider>
  );
}
