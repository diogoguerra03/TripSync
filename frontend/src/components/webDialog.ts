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
  /**
   * What to focus on close when no other dialog is open beneath this one; by default the last
   * element that had focus outside the dialogs. (With a dialog beneath, focus goes back INSIDE it.)
   */
  restoreTo?: HTMLElement | null;
  /**
   * False takes the dialog off the stack (and hands focus back) while it stays mounted, for a
   * dialog that is only finishing an exit animation. Default true.
   */
  enabled?: boolean;
};

type Entry = {
  ref: RefObject<unknown>;
  latest: { current: Pick<Options, 'onEscape' | 'locked'> };
  /** The element inside this dialog that had focus last (kept while focus is elsewhere). */
  lastFocused: HTMLElement | null;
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
 * Where focus goes back to inside a dialog that another one was opened over: the element that had
 * focus there last, if it is still in the dialog and Tab can reach it; else the opener, if it is in
 * the dialog; else the first tabbable control; else the dialog itself (tabindex -1). The opener is
 * not enough on its own: it is null when nothing had focus at that moment (a press on the backdrop
 * leaves focus on the body).
 */
function restoreTargetIn(entry: Entry, opener: HTMLElement | null): HTMLElement | null {
  const container = entry.ref.current as HTMLElement | null;
  if (!container || typeof container.querySelectorAll !== 'function') return null;
  const usable = (el: HTMLElement | null): el is HTMLElement =>
    !!el &&
    el !== container &&
    el.isConnected &&
    container.contains(el) &&
    isTabbable(el, container);
  if (usable(entry.lastFocused)) return entry.lastFocused;
  if (usable(opener)) return opener;
  return tabbableIn(container)[0] ?? container;
}

/**
 * Wires the dialog element up: Escape, focus trap, initial focus, and focus back to whatever had
 * it before the dialog opened. Pass the dialog's View ref (a DOM element on the web).
 */
export function useWebDialog(
  ref: RefObject<unknown>,
  { onEscape, locked, initialFocus, restoreTo, enabled = true }: Options,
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
    if (!isWeb || !enabled) return;
    const container = ref.current as HTMLElement | null;
    const dom = !!container && typeof container.querySelectorAll === 'function';
    // The dialog this one opens over, if any: focus goes back into it, not to the page behind.
    const under = topmost();
    const entry: Entry = { ref, latest, lastFocused: null };
    const unregister = register(entry);
    if (!container || !dom) return unregister;
    const doc = container.ownerDocument;
    // Remember the last element of this dialog that had focus, for when a dialog opened over it
    // closes (focusin bubbles, so one listener on the dialog sees every control inside).
    const onFocusIn = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target && target !== container) entry.lastFocused = target;
    };
    container.addEventListener?.('focusin', onFocusIn);
    // The element that opened the dialog (see trackFocus), if it is still there.
    const opener = returnTarget.current ?? null;
    const outside = opener ?? (lastOutside?.isConnected ? lastOutside : null);
    const first = initial.current?.current as HTMLElement | null | undefined;
    if (first && typeof first.focus === 'function') first.focus();
    else focusInitial(container);

    return () => {
      unregister();
      container.removeEventListener?.('focusin', onFocusIn);
      // The screen behind is inert until the navigator has made it the active one again, which
      // can take a few ticks: try until the focus sticks, unless the user has moved on.
      let tries = 0;
      const restore = () => {
        // A dialog still open beneath this one gets its focus back; only without one does focus
        // return to the page (the dashboard button that opened the first dialog).
        const target = under && stack.includes(under) ? restoreTargetIn(under, opener) : outside;
        if (!target?.isConnected) return;
        // Unless the user has moved on. Focus still resting on this dialog, on something inert, or
        // on something hidden from assistive technology (a backdrop, which takes focus when it is
        // pressed) has not: a dialog that stays mounted to fade out keeps the focus until the
        // browser's next rendering step takes it away from the now inert element. The same goes for
        // the page's main region: when the screen behind a dialog route becomes current again its
        // shield parks the focus there (SceneShield) before this runs, and the opener is better.
        const now = doc.activeElement as HTMLElement | null;
        const stranded =
          !now ||
          now === doc.body ||
          now === target ||
          container.contains(now) ||
          (typeof now.matches === 'function' && now.matches('main, [role="main"]')) ||
          (typeof now.closest === 'function' && !!now.closest('[inert], [aria-hidden="true"]'));
        if (!stranded) return;
        target.focus();
        if (doc.activeElement !== target && ++tries < 10) setTimeout(restore, 30);
      };
      setTimeout(restore, 0);
    };
  }, [isWeb, enabled, ref]);

  // When a request ends and its disabled controls come back, focus that was dropped to the page
  // returns to the dialog.
  useEffect(() => {
    const container = ref.current as HTMLElement | null;
    if (!isWeb || !enabled || locked || !container) return;
    if (typeof container.querySelectorAll !== 'function') return;
    if (topmost()?.ref !== ref) return;
    const active = container.ownerDocument.activeElement;
    if (!active || active === container.ownerDocument.body) container.focus();
  }, [isWeb, enabled, locked, ref]);
}
