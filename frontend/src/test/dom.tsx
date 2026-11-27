/** Helpers for the `*.dom.test.tsx` suites: react-native-web rendered into jsdom. */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

/** Renders into a fresh document body (replacing whatever was mounted). */
export async function mount(node: ReactNode) {
  await unmount();
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(node));
  return { rerender: (next: ReactNode) => act(async () => root!.render(next)) };
}

export async function unmount() {
  if (root) await act(async () => root!.unmount());
  root = null;
  document.body.innerHTML = '';
}

/** The element with this accessible name (`aria-label`). */
export function named(name: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[aria-label="${name}"]`);
  if (!found) throw new Error(`No element named "${name}"`);
  return found;
}

export const focused = () => document.activeElement?.getAttribute('aria-label');
export const focus = (element: HTMLElement) => act(async () => element.focus());
export const click = (element: HTMLElement) => act(async () => element.click());

/**
 * A key pressed on an element. A browser turns Enter and Space on a native button into a click;
 * jsdom does not, so that step is done here, as the browser would (unless the key was refused).
 */
export async function press(element: Element, key: string) {
  await act(async () => {
    const init = { key, bubbles: true, cancelable: true };
    const allowed = element.dispatchEvent(new KeyboardEvent('keydown', init));
    element.dispatchEvent(new KeyboardEvent('keyup', init));
    if (allowed && element.tagName === 'BUTTON' && (key === 'Enter' || key === ' ')) {
      (element as HTMLButtonElement).click();
    }
  });
}
