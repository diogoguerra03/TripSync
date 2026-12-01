import { useFocusEffect } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

type TabBarLock = {
  locked: boolean;
  /** Locks the tab bar; returns the function that releases this lock. */
  acquire: () => () => void;
  /** A dialog holds unsaved input or a running save: its route must not be popped on blur. */
  protectedDialog: boolean;
  /** Same shape as `acquire`, for `protectedDialog`. */
  protect: () => () => void;
  /** A dialog's overlay is to cover the bottom tab bar too. */
  covered: boolean;
  /** Same shape as `acquire`, for `covered`. */
  cover: () => () => void;
};

const TabBarLockContext = createContext<TabBarLock>({
  locked: false,
  acquire: () => () => {},
  protectedDialog: false,
  protect: () => () => {},
  covered: false,
  cover: () => () => {},
});

/** A counter that can be raised and lowered by independent owners; each release works once. */
function useCounter() {
  const [count, setCount] = useState(0);
  const raise = useCallback(() => {
    let released = false;
    setCount((n) => n + 1);
    return () => {
      if (released) return;
      released = true;
      setCount((n) => n - 1);
    };
  }, []);
  return [count, raise] as const;
}

/**
 * Lets a dialog that lives inside the tabs (the Edit trip dialog) make the sidebar / tab bar
 * inert while it is open. The bar is not covered by the dialog's backdrop, so without this a tab
 * could be switched behind a form that has unsaved input or a request in flight, leaving that form
 * hidden in the trip's stack. Mount it around the tab navigator (see `(tabs)/_layout`).
 */
export function TabBarLockProvider({ children }: { children: ReactNode }) {
  const [locks, acquire] = useCounter();
  const [protections, protect] = useCounter();
  const [covers, cover] = useCounter();
  const value = useMemo(
    () => ({
      locked: locks > 0,
      acquire,
      protectedDialog: protections > 0,
      protect,
      covered: covers > 0,
      cover,
    }),
    [locks, acquire, protections, protect, covers, cover],
  );
  return <TabBarLockContext.Provider value={value}>{children}</TabBarLockContext.Provider>;
}

/** True while some dialog holds the tab bar locked. */
export function useTabBarLocked(): boolean {
  return useContext(TabBarLockContext).locked;
}

/**
 * Locks the tab bar for as long as the calling screen is focused (and mounted). It is released when
 * the screen loses focus, so a screen that somehow ends up behind another tab can never leave the
 * bar locked for good.
 */
export function useLockTabBar(): void {
  const { acquire } = useContext(TabBarLockContext);
  useFocusEffect(useCallback(() => acquire(), [acquire]));
}

/** True while the focused dialog wants the bottom tab bar covered. */
export function useTabBarCovered(): boolean {
  return useContext(TabBarLockContext).covered;
}

/**
 * While the calling screen is focused, the bottom tab bar gives up its space on narrow screens, so
 * that the dialog's backdrop and sheet reach the bottom edge. The wide sidebar stays.
 */
export function useCoverTabBar(): void {
  const { cover } = useContext(TabBarLockContext);
  useFocusEffect(useCallback(() => cover(), [cover]));
}

/** True while a dialog holds unsaved input or a running save (see `useProtectDialog`). */
export function useDialogProtected(): boolean {
  return useContext(TabBarLockContext).protectedDialog;
}

/**
 * Marks the calling dialog as holding something that must not be thrown away silently while
 * `active`. The tab navigator reads it to leave the dialog's route alone when the tab loses focus.
 */
export function useProtectDialog(active: boolean): void {
  const { protect } = useContext(TabBarLockContext);
  useEffect(() => (active ? protect() : undefined), [active, protect]);
}
