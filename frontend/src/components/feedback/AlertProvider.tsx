import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
  type ComponentRef,
} from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';

import { AlertContext } from './alertContext';
import { alertReducer, initialAlertState, settleRequest, type PendingRequest } from './alertState';
import { MAX_DEPTH, type AlertApi, type AlertOptions, type DialogKind } from './alertTypes';
import { AlertDialog } from './AlertDialog';
import { ToastViewport } from './ToastViewport';
import { useSessionKey } from './useSessionKey';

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
 * - A request from an earlier session never gets a dialog on screen. The committed generation is
 *   recorded in a layout effect (not a passive one, which runs after the browser may have run
 *   other code), and a request made from a closure of the previous user between the commit and
 *   that effect (a child's own layout effect, say) is dropped by the reducer, which knows the
 *   generation from the render in which the session changed, and answered "no" by the same layout
 *   effect. `settleRequest` closes a dialog even when no request is waiting for it, so nothing can
 *   be left on screen that cannot be closed (the app behind it would stay `inert`).
 * - Presentation: native uses a transparent RN `Modal`, which sits above every screen including the
 *   New trip `transparentModal` route (and, being its own window, takes the toasts' viewport
 *   inside it); the web draws an overlay above the app, so the toasts and the keyboard stack
 *   (`useWebDialog`) work the same way as for the app's other dialogs.
 * - An answered dialog fades out (see `AlertDialog`) without delaying its promise: it is marked
 *   `closing`, which takes it out of every interaction at once, and removed when the fade is over.
 */
export function AlertProvider({ children }: { children: ReactNode }) {
  const sessionKey = useSessionKey();
  const [state, dispatch] = useReducer(alertReducer, initialAlertState);
  // Settled during render, like the toasts: the new session never sees the old one's dialogs.
  if (state.sessionKey !== sessionKey) dispatch({ type: 'session', key: sessionKey });

  const { generation, dialogs } = state;
  const pending = useRef(new Map<number, PendingRequest>());
  const scopes = useRef(new Map<number, string>());
  const nextKey = useRef(0);
  // What a request is checked against: the generation that has been committed.
  const liveGeneration = useRef(generation);
  const wrapper = useRef<ComponentRef<typeof View>>(null);

  const settle = useCallback((key: number, confirmed: boolean) => {
    scopes.current.delete(key);
    settleRequest(pending.current, dispatch, key, confirmed);
  }, []);
  const remove = useCallback((key: number) => dispatch({ type: 'remove', key }), []);

  // A new session: whatever was asked in the old one is answered "no", in the commit itself (a
  // layout effect: nothing, not even a passive effect, runs between the commit and this).
  useLayoutEffect(() => {
    liveGeneration.current = generation;
    pending.current.forEach((request, key) => {
      if (request.generation === generation) return;
      pending.current.delete(key);
      request.resolve(false);
    });
  }, [generation]);

  // Unmounting leaves nobody waiting.
  useEffect(() => {
    const open = pending.current;
    return () => {
      open.forEach((request) => request.resolve(false));
      open.clear();
    };
  }, []);

  const api = useMemo<AlertApi>(() => {
    const open = (kind: DialogKind, options: AlertOptions) =>
      new Promise<boolean>((resolve) => {
        if (generation !== liveGeneration.current || pending.current.size >= MAX_DEPTH) {
          resolve(false);
          return;
        }
        const key = ++nextKey.current;
        pending.current.set(key, { generation, resolve });
        if (options.scope !== undefined) scopes.current.set(key, options.scope);
        dispatch({
          type: 'open',
          generation,
          entry: { key, kind, options, opener: currentOpener(), closing: false },
        });
      });
    return {
      alert: async (options) => {
        await open('alert', options);
      },
      confirm: (options) => open('confirm', options),
      dismissScope: (scope) =>
        [...pending.current.keys()]
          .filter((key) => scopes.current.get(key) === scope)
          .forEach((key) => settle(key, false)),
    };
  }, [generation, settle]);

  // Dialogs that are still answerable; the ones that are only fading out do not count.
  const live = dialogs.filter((d) => !d.closing);
  const top = live[live.length - 1];
  const isOpen = live.length > 0;

  // The app behind the dialogs is not reachable (web: inert covers keyboard, pointer and screen
  // readers; native modals do that themselves).
  useEffect(() => {
    const element = wrapper.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !element?.setAttribute) return;
    if (isOpen) element.setAttribute('inert', '');
    else element.removeAttribute('inert');
    return () => element.removeAttribute('inert');
  }, [isOpen]);

  const layer = (
    <View pointerEvents="box-none" style={styles.layer}>
      {dialogs.map((entry) => (
        <AlertDialog
          key={entry.key}
          entry={entry}
          active={entry === top}
          onSettle={settle}
          onGone={remove}
        />
      ))}
      {Platform.OS === 'web' || !isOpen ? null : <ToastViewport placement="modal" />}
    </View>
  );

  return (
    <AlertContext.Provider value={api}>
      <View ref={wrapper} style={styles.app}>
        {children}
      </View>
      {dialogs.length > 0 ? (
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
