import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/** How much shorter than the window the visible area must be to mean an on-screen keyboard. */
const WEB_KEYBOARD_MIN = 150;

const TEXT_ENTRY = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * Whether an on-screen keyboard is up. Floating navigation hides meanwhile: it would otherwise sit
 * on top of the keyboard, over the field being typed into.
 *
 * Native: the keyboard's own events. Web: a text field has focus and the visual viewport is
 * clearly shorter than the window (a phone's keyboard); a desktop browser never qualifies. Read in
 * effects only (the static export has no window).
 */
export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      const show = Keyboard.addListener('keyboardDidShow', () => setVisible(true));
      const hide = Keyboard.addListener('keyboardDidHide', () => setVisible(false));
      return () => {
        show.remove();
        hide.remove();
      };
    }
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const update = () => {
      const active = document.activeElement;
      const typing = !!active && TEXT_ENTRY.has(active.tagName);
      setVisible(typing && window.innerHeight - viewport.height > WEB_KEYBOARD_MIN);
    };
    viewport.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      viewport.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, []);

  return visible;
}
