import { useEffect, type RefObject } from 'react';
import { Platform } from 'react-native';

type AttributeNode = {
  setAttribute?: (name: string, value: string) => void;
  removeAttribute?: (name: string) => void;
  hasAttribute?: (name: string) => boolean;
};

/**
 * Web: tells assistive technology that a button which is busy cannot be used right now, without
 * disabling it (that would drop the keyboard focus, often on this very button). react-native-web
 * offers no prop for this: every one that sets `aria-disabled` on a button disables it too, so the
 * attribute is set on the element. `disabled` is the button's own disabled state, which keeps the
 * attribute to itself.
 */
export function useWebBusy(ref: RefObject<unknown>, busy: boolean, disabled: boolean) {
  useEffect(() => {
    if (Platform.OS !== 'web' || disabled || !busy) return;
    const node = ref.current as AttributeNode | null;
    node?.setAttribute?.('aria-disabled', 'true');
    return () => {
      // A button that has meanwhile been disabled keeps the attribute React gave it.
      if (!node?.hasAttribute?.('disabled')) node?.removeAttribute?.('aria-disabled');
    };
  }, [ref, busy, disabled]);
}
