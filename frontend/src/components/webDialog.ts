import { useEffect, useRef, type RefObject } from 'react';
import { Platform } from 'react-native';

/**
 * Keyboard and focus behavior of modal dialogs on the web (no-ops on native, where the platform
 * keeps focus inside a modal screen by itself).
 *
 * - One keydown listener on `window`, in the CAPTURE phase, serves every open dialog. Text inputs
 *   (react-native-web) stop key events from bubbling, so a listener on `document` or on the dialog
 *   never sees Tab or Escape pressed inside a field; in the capture phase nothing can hide the key.
 * - Dialogs register on a stack in the order they open. Only the topmost one handles Tab and
 *   Escape; the ones below it ignore the keyboard until it closes.
 * - Tab is moved by hand inside the topmost dialog (never left to the browser), over the elements
 *   `tabbableIn` finds, so focus cannot escape even when the first or last control is a text field,
 *   a disabled control drops out, or nothing at all can take focus.
 *
 * Everything here runs inside effects, so the static export never touches `window` or `document`.
 */

const FOCUSABLE =
  'a[href], button, input, select, textarea, summary, [contenteditable="true"], [tabindex]';
const DIALOG_ROLES = '[role="dialog"], [role="alertdialog"]';

/** Whether Tab can currently reach `el`, which sits inside `container`. */
export function isTabbable(el: HTMLElement, container: HTMLElement): boolean {
  const tabindex = el.getAttribute('tabindex');
  if (tabindex !== null && Number(tabindex) < 0) return false;
  if (el.hasAttribute('disabled')) return false;
  if (el.tagName === 'INPUT' && el.getAttribute('type') === 'hidden') return false;
  // Hidden from everyone, or switched off, by the element or anything around it up to the dialog.
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if (
      node.hasAttribute('hidden') ||
      node.hasAttribute('inert') ||
      node.getAttribute('aria-hidden') === 'true'
    ) {
      return false;
    }
    if (node === container) break;
  }
  // Not rendered (display: none somewhere above) or invisible.
  if (el.getClientRects().length === 0) return false;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  return style?.visibility !== 'hidden' && style?.visibility !== 'collapse';
}

/** The elements Tab can reach inside `container`, in DOM order. */
export function tabbableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) =>
    isTabbable(el, container),
  );
}

const PRECEDING = 2;
const FOLLOWING = 4;

/**
 * Moves focus one step with Tab (or Shift+Tab) inside `container` and cancels the key: from the
 * last element to the first and back, and from focus that has strayed outside, or rests on the
 * container itself, to the first (last) element. Focus on an element Tab cannot reach (for example
 * one that just became disabled) moves to its neighbor. With nothing to focus at all, focus rests
 * on the container. Returns true when it handled the key.
 *
 * Fields that are read-only while a request runs stay in the loop: keyboard users can still read
 * them, and the loop never reaches the page behind. Disabled buttons drop out.
 */
export function wrapTab(event: KeyboardEvent, container: HTMLElement): boolean {
  if (event.key !== 'Tab' || event.defaultPrevented) return false;
  const items = tabbableIn(container);
  event.preventDefault();
  if (items.length === 0) {
    container.focus();
    return true;
  }
  const backwards = event.shiftKey;
  const active = container.ownerDocument.activeElement as HTMLElement | null;
  const first = items[0];
  const last = items[items.length - 1];
  const inside = active !== null && active !== container && container.contains(active);
  let target: HTMLElement;
  if (!inside) {
    target = backwards ? last : first;
  } else {
    const index = items.indexOf(active);
    if (index >= 0) {
      target = items[(index + (backwards ? items.length - 1 : 1)) % items.length];
    } else {
      // Focus is on something Tab skips: continue from where it is.
      const toward = backwards ? PRECEDING : FOLLOWING;
      const candidates = backwards ? [...items].reverse() : items;
      target =
        candidates.find((item) => active.compareDocumentPosition(item) & toward) ??
        (backwards ? last : first);
    }
  }
  target.focus();
  return true;
}

/** The first form control, else the first tabbable element, else the container (tabIndex -1). */
export function focusInitial(container: HTMLElement) {
  const items = tabbableIn(container);
  const control = items.find((el) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
  (control ?? items[0] ?? container).focus();
}

/** The last element outside any dialog that took focus: what to hand focus back to on close. */
let lastOutside: HTMLElement | null = null;

/**
 * Starts remembering which element had focus outside dialogs (web only; returns the cleanup). It
 * has to run before a dialog opens: the moment it does, the screen behind turns inert and the
 * browser drops that screen's focus, so the opener can no longer be read from `activeElement`.
 */
export function trackFocus(): () => void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return () => {};
  const onFocusIn = (event: FocusEvent) => {
    const target = event.target;
    if (target instanceof HTMLElement && !target.closest(DIALOG_ROLES)) lastOutside = target;
  };
  document.addEventListener('focusin', onFocusIn);
  return () => {
    document.removeEventListener('focusin', onFocusIn);
    lastOutside = null;
  };
}

type Options = {
  /** Called for an unhandled Escape. */
  onEscape: () => void;
  /** True while the dialog must not be closed (a request is running). */
  locked: boolean;
  /** The element to focus on open (a ref to it); by default the first form control. */
  initialFocus?: RefObject<unknown>;
  /** What to focus on close; by default the last element that had focus outside the dialogs. */
  restoreTo?: HTMLElement | null;
};

type Entry = {
  ref: RefObject<unknown>;
  latest: { current: Pick<Options, 'onEscape' | 'locked'> };
};

/** Open dialogs, the topmost last. */
const stack: Entry[] = [];
let detach: (() => void) | null = null;
let pendingEscape: ReturnType<typeof setTimeout> | undefined;

const topmost = () => stack[stack.length - 1];

function onKeyDown(event: KeyboardEvent) {
  const entry = topmost();
  if (!entry) return;
  if (event.key === 'Tab') {
    const container = entry.ref.current as HTMLElement | null;
    if (container && typeof container.querySelectorAll === 'function') wrapTab(event, container);
    return;
  }
  if (event.key !== 'Escape' || event.isComposing) return;
  // Decide one tick later, after the controls inside have had their turn: a key one of them used
  // (closing the country list or a calendar calls preventDefault) does not close the dialog too.
  clearTimeout(pendingEscape);
  pendingEscape = setTimeout(() => {
    if (event.defaultPrevented || topmost() !== entry || entry.latest.current.locked) return;
    entry.latest.current.onEscape();
  }, 0);
}

function register(entry: Entry): () => void {
  stack.push(entry);
  if (
    stack.length === 1 &&
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
  ) {
    const target = window;
    target.addEventListener('keydown', onKeyDown, { capture: true });
    detach = () => target.removeEventListener('keydown', onKeyDown, { capture: true });
  }
  return () => {
    const index = stack.indexOf(entry);
    if (index >= 0) stack.splice(index, 1);
    if (stack.length === 0) {
      clearTimeout(pendingEscape);
      detach?.();
      detach = null;
    }
  };
}

/** Whether the dialog with this ref is the one that currently owns the keyboard (for tests). */
export const dialogDepth = () => stack.length;

/**
 * Wires the dialog element up: Escape, focus trap, initial focus, and focus back to whatever had
 * it before the dialog opened. Pass the dialog's View ref (a DOM element on the web).
 */
export function useWebDialog(
  ref: RefObject<unknown>,
  { onEscape, locked, initialFocus, restoreTo }: Options,
) {
  const isWeb = Platform.OS === 'web';
  const latest = useRef({ onEscape, locked });
  useEffect(() => {
    latest.current = { onEscape, locked };
  });
  const initial = useRef(initialFocus);
  const returnTarget = useRef(restoreTo);
  useEffect(() => {
    initial.current = initialFocus;
    returnTarget.current = restoreTo;
  });

  // Keyboard and focus: join the stack of open dialogs, move focus in on open, hand it back on
  // close.
  useEffect(() => {
    if (!isWeb) return;
    const container = ref.current as HTMLElement | null;
    const dom = !!container && typeof container.querySelectorAll === 'function';
    const unregister = register({ ref, latest });
    if (!container || !dom) return unregister;
    const doc = container.ownerDocument;
    // The element that opened the dialog (see trackFocus), if it is still there.
    const returnTo = returnTarget.current ?? (lastOutside?.isConnected ? lastOutside : null);
    const first = initial.current?.current as HTMLElement | null | undefined;
    if (first && typeof first.focus === 'function') first.focus();
    else focusInitial(container);

    return () => {
      unregister();
      // The screen behind is inert until the navigator has made it the active one again, which
      // can take a few ticks: try until the focus sticks, unless the user has moved on.
      let tries = 0;
      const restore = () => {
        if (!returnTo?.isConnected) return;
        const now = doc.activeElement;
        if (now && now !== doc.body && now !== returnTo) return;
        returnTo.focus();
        if (doc.activeElement !== returnTo && ++tries < 10) setTimeout(restore, 30);
      };
      setTimeout(restore, 0);
    };
  }, [isWeb, ref]);

  // When a request ends and its disabled controls come back, focus that was dropped to the page
  // returns to the dialog.
  useEffect(() => {
    const container = ref.current as HTMLElement | null;
    if (!isWeb || locked || !container || typeof container.querySelectorAll !== 'function') return;
    if (topmost()?.ref !== ref) return;
    const active = container.ownerDocument.activeElement;
    if (!active || active === container.ownerDocument.body) container.focus();
  }, [isWeb, locked, ref]);
}
