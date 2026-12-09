import { useIsFocused } from 'expo-router';
import { useEffect, useRef, type ComponentRef, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

/**
 * The focus was inside a screen when it stopped being the current one: the current screen takes it
 * (one document, one focus, so one flag for all the screens).
 */
let focusHandoff = false;

/** How long (ms) a screen that became the current one waits for its content to take the focus. */
const SETTLE_MS = 1000;

/**
 * Wraps each screen of the tabs (My Trips, Profile, a trip) so that a screen that is no longer the
 * current one cannot be reached at all, from the moment the navigation changes, while its
 * transition still shows it fading out: on the web it is `inert` (no focus, no clicks, nothing for
 * assistive technology); on native its content is hidden from screen readers.
 *
 * It follows the navigation state, not the animation: an interrupted or rapid navigation leaves
 * exactly the current screen reachable, whatever is still moving. Nothing is remounted (the same
 * element, an attribute changes), so scroll positions, forms, maps and requests in flight are kept.
 *
 * Focus is never left behind: when the focus was inside the screen that is left (it would end on
 * the page itself once that screen is inert), or when a screen becomes the current one again with
 * the focus stranded, the focus moves to the current screen's main content, as soon as it is drawn
 * (a screen opened for the first time draws its content a few frames later). Not on a page load
 * (hydration, a deep link): it keeps the browser's own starting point. A screen or dialog that puts
 * the focus somewhere itself is left alone.
 */
export function SceneShield({ active, children }: { active: boolean; children: ReactNode }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const wasInactive = useRef(false);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const element = ref.current as unknown as HTMLElement | null;
    if (!element?.setAttribute) return;
    const document = element.ownerDocument;
    if (!active) {
      wasInactive.current = true;
      // Before `inert` takes the focus away (to the page itself): say where it has to go.
      if (element.contains(document.activeElement)) focusHandoff = true;
      element.setAttribute('inert', '');
      return;
    }
    element.removeAttribute('inert');
    // From the next frame (after the screen's or a dialog's own focus handling) until the focus
    // has a place, for a limited time.
    let frame = 0;
    const until = performance.now() + SETTLE_MS;
    const settle = () => {
      const now = document.activeElement as HTMLElement | null;
      const shield = now?.closest('[data-testid="scene-shield"]');
      // Still in the screen that is being left (it becomes inert in a moment).
      const elsewhere = !!shield && shield !== element;
      const stranded = !now || now === document.body || !!now.closest('[inert]') || elsewhere;
      if (!stranded) {
        focusHandoff = false;
        return;
      }
      const main = element.querySelector<HTMLElement>('main, [role="main"]');
      if (main && (wasInactive.current || focusHandoff || elsewhere)) {
        focusHandoff = false;
        main.setAttribute('tabindex', '-1');
        main.focus({ preventScroll: true });
        return;
      }
      if (performance.now() < until) frame = requestAnimationFrame(settle);
    };
    frame = requestAnimationFrame(settle);
    return () => cancelAnimationFrame(frame);
  }, [active]);

  return (
    <View
      ref={ref}
      style={styles.fill}
      // Native: out of the screen reader's reach while it is not the current screen.
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      testID="scene-shield"
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });

/**
 * `SceneShield` for a screen of a navigator (its `screenLayout`): whether the screen is the current
 * one comes from the navigation itself, read the way React Navigation intends during render.
 */
export function ScreenShield({ children }: { children: ReactNode }) {
  return <SceneShield active={useIsFocused()}>{children}</SceneShield>;
}
