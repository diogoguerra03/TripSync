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
import { AccessibilityInfo, Platform } from 'react-native';

import { ToastContext, ToastInternalContext, type ToastInternal } from './toastContext';
import { initialToastState, toastReducer, type ToastAction } from './toastState';
import {
  DEFAULT_DURATION,
  type ToastApi,
  type ToastOptions,
  type ToastShortcutOptions,
  type ToastVariant,
} from './toastTypes';
import { ToastViewport } from './ToastViewport';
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
  };
}

/**
 * Owns the toasts: what is on screen, what waits for a free slot, and the API to add and dismiss
 * them. Mounted once, inside the auth provider.
 *
 * Toasts can carry user-specific text (a trip's name), so they never outlive the session that
 * showed them: when the signed-in user changes, or signs out, everything is cleared and the
 * generation advances. The `useToast()` object is made per generation, so a closure that kept the
 * previous one (an answer arriving late for the old user) can no longer show or dismiss anything.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const sessionKey = useSessionKey();
  const [state, dispatch] = useReducer(toastReducer, initialToastState);
  // Settled during render: children of the new session never see the old session's toasts.
  if (state.sessionKey !== sessionKey) dispatch({ type: 'session', key: sessionKey });

  const timing = useRef<ToastInternal['timing']['current']>(new Map());
  const { generation } = state;

  const api = useMemo(() => makeApi(dispatch, generation), [generation]);

  // A new session starts with no clocks.
  useEffect(() => {
    timing.current.clear();
  }, [generation]);

  // Native: announce what appears (the web toasts are live regions). Once per content: a toast
  // replaced by an identical one is not read out again.
  const announced = useRef(new Map<string, string>());
  useEffect(() => {
    const live = new Set(state.active.map((t) => t.id));
    announced.current.forEach((_, id) => {
      if (!live.has(id)) announced.current.delete(id);
    });
    for (const toast of state.active) {
      if (toast.leaving) continue;
      const text = toast.description ? `${toast.title}. ${toast.description}` : toast.title;
      const signature = `${toast.variant}|${text}`;
      if (announced.current.get(toast.id) === signature) continue;
      announced.current.set(toast.id, signature);
      if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(text);
    }
  }, [state.active]);

  const expire = useCallback(
    (id: string) => dispatch({ type: 'dismiss', generation, id }),
    [generation],
  );
  const remove = useCallback((id: string) => {
    timing.current.delete(id);
    dispatch({ type: 'remove', id });
  }, []);

  const [modalHosts, setModalHosts] = useState(0);
  const registerModalHost = useCallback(() => {
    setModalHosts((n) => n + 1);
    return () => setModalHosts((n) => n - 1);
  }, []);

  const internal = useMemo<ToastInternal>(
    () => ({ toasts: state.active, expire, remove, timing, modalHosts, registerModalHost }),
    [state.active, expire, remove, modalHosts, registerModalHost],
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
