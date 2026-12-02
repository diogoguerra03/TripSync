import { useLayoutEffect, useRef, type ComponentRef } from 'react';
import { Platform, type View } from 'react-native';

type DomNode = {
  contains?: (other: unknown) => boolean;
  focus?: (options?: { preventScroll: boolean }) => void;
  isConnected?: boolean;
};

const dom = (node: unknown) => node as DomNode | null | undefined;

/** Web: moves the focus without scrolling. Nothing on native. */
export function focusNode(node: unknown): boolean {
  if (Platform.OS !== 'web' || dom(node)?.isConnected === false) return false;
  const focus = dom(node)?.focus;
  if (!focus) return false;
  focus.call(node, { preventScroll: true });
  return true;
}

/** Web: the focus is nowhere (e.g. its element was moved in the page): put it back. */
export function restoreFocus(node: unknown) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (!document.activeElement || document.activeElement === document.body) focusNode(node);
}

/**
 * Web: for a row or a card that can disappear while the focus is in it (deleted, hidden once done,
 * removed by someone else): `onVanish` runs just before it goes, to move the focus elsewhere.
 */
export function useVanishingFocus(onVanish: () => void) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const latest = useRef(onVanish);
  useLayoutEffect(() => {
    latest.current = onVanish;
  });
  useLayoutEffect(() => {
    const node = ref.current;
    return () => {
      if (Platform.OS !== 'web' || typeof document === 'undefined') return;
      if (document.activeElement && dom(node)?.contains?.(document.activeElement)) latest.current();
    };
  }, []);
  return ref;
}
