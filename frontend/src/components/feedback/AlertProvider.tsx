import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
  type ComponentRef,
} from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';

import { AlertContext } from './alertContext';
import { MAX_DEPTH, type AlertApi, type AlertOptions, type DialogKind } from './alertTypes';
import { AlertDialog, type DialogEntry } from './AlertDialog';
import { ToastViewport } from './ToastViewport';
import { useSessionKey } from './useSessionKey';

type State = { sessionKey: string | null; generation: number; dialogs: DialogEntry[] };
type Action =
  | { type: 'open'; entry: DialogEntry }
  | { type: 'close'; key: number }
  | { type: 'session'; key: string };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'open':
      return { ...state, dialogs: [...state.dialogs, action.entry] };
    case 'close':
      return { ...state, dialogs: state.dialogs.filter((d) => d.key !== action.key) };
    case 'session':
      if (action.key === state.sessionKey) return state;
      return { sessionKey: action.key, generation: state.generation + 1, dialogs: [] };
  }
}

type Pending = { generation: number; resolve: (confirmed: boolean) => void };

/** The element that has focus now, to give focus back to it when the dialog closes (web). */
function currentOpener(): HTMLElement | null {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return null;
  const active = document.activeElement;
  return typeof HTMLElement !== 'undefined' &&
    active instanceof HTMLElement &&
    active !== document.body
    ? active
    : null;
}

/**
 * Owns the alert and confirmation dialogs. Mounted once, inside the auth provider.
 *
 * - Dialogs stack (at most `MAX_DEPTH`); only the topmost reacts to input and is visible to
 *   assistive technology. On the web the app behind them is `inert`.
 * - Every request is a promise that is settled exactly once. Whatever is still open when the
 *   provider unmounts, or when the signed-in user changes or signs out, is closed and resolves
 *   `false`; the same goes for a request from a closure of an earlier session.
 * - Presentation: native uses a transparent RN `Modal`, which sits above every screen including the
 *   New trip `transparentModal` route (and, being its own window, takes the toasts' viewport
 *   inside it); the web draws an overlay above the app, so the toasts and the keyboard stack
 *   (`useWebDialog`) work the same way as for the app's other dialogs.
 */
export function AlertProvider({ children }: { children: ReactNode }) {
  const sessionKey = useSessionKey();
  const [state, dispatch] = useReducer(reducer, {
    sessionKey: null,
    generation: 0,
    dialogs: [],
  });
  // Settled during render, like the toasts: the new session never sees the old one's dialogs.
  if (state.sessionKey !== sessionKey) dispatch({ type: 'session', key: sessionKey });

  const { generation, dialogs } = state;
  const pending = useRef(new Map<number, Pending>());
  const nextKey = useRef(0);
  const currentGeneration = useRef(generation);
  const wrapper = useRef<ComponentRef<typeof View>>(null);

  const settle = useCallback((key: number, confirmed: boolean) => {
    const entry = pending.current.get(key);
    if (!entry) return; // already answered
    pending.current.delete(key);
    dispatch({ type: 'close', key });
    entry.resolve(confirmed);
  }, []);

  // A new session: whatever was asked in the old one is answered "no".
  useEffect(() => {
    currentGeneration.current = generation;
    pending.current.forEach((entry, key) => {
      if (entry.generation === generation) return;
      pending.current.delete(key);
      entry.resolve(false);
    });
  }, [generation]);

  // Unmounting leaves nobody waiting.
  useEffect(() => {
    const open = pending.current;
    return () => {
      open.forEach((entry) => entry.resolve(false));
      open.clear();
    };
  }, []);

  const api = useMemo<AlertApi>(() => {
    const open = (kind: DialogKind, options: AlertOptions) =>
      new Promise<boolean>((resolve) => {
        if (generation !== currentGeneration.current || pending.current.size >= MAX_DEPTH) {
          resolve(false);
          return;
        }
        const key = ++nextKey.current;
        pending.current.set(key, { generation, resolve });
        dispatch({ type: 'open', entry: { key, kind, options, opener: currentOpener() } });
      });
    return {
      alert: async (options) => {
        await open('alert', options);
      },
      confirm: (options) => open('confirm', options),
    };
  }, [generation]);

  // The app behind the dialogs is not reachable (web: inert covers keyboard, pointer and screen
  // readers; native modals do that themselves).
  const isOpen = dialogs.length > 0;
  useEffect(() => {
    const element = wrapper.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !element?.setAttribute) return;
    if (isOpen) element.setAttribute('inert', '');
    else element.removeAttribute('inert');
    return () => element.removeAttribute('inert');
  }, [isOpen]);

  const top = dialogs[dialogs.length - 1];
  const layer = (
    <View pointerEvents="box-none" style={styles.layer}>
      {dialogs.map((entry) => (
        <AlertDialog key={entry.key} entry={entry} active={entry === top} onSettle={settle} />
      ))}
      {Platform.OS === 'web' ? null : <ToastViewport placement="modal" />}
    </View>
  );

  return (
    <AlertContext.Provider value={api}>
      <View ref={wrapper} style={styles.app}>
        {children}
      </View>
      {isOpen ? (
        Platform.OS === 'web' ? (
          layer
        ) : (
          <Modal
            testID="alert-modal"
            transparent
            visible
            animationType="none"
            statusBarTranslucent
            // Android Back (and the iOS accessibility escape): the top dialog, if it may be closed.
            onRequestClose={() => {
              if (top && (top.options.dismissible ?? true)) settle(top.key, false);
            }}
          >
            {layer}
          </Modal>
        )
      ) : null}
    </AlertContext.Provider>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1 },
  // Above every screen, below the toasts (zIndex 10000).
  layer: { ...StyleSheet.absoluteFill, zIndex: 9_000, elevation: 9_000 },
});
