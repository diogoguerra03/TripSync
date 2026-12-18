import { act, cleanup, render } from '@testing-library/react-native';
import { useRef, type ComponentRef } from 'react';
import { Platform, View } from 'react-native';

import { focusInitial, isTabbable, tabbableIn, useWebDialog, wrapTab } from './webDialog';

/**
 * The tests run without a DOM (jest-expo's native environment), so a small fake of the pieces the
 * trap touches stands in: elements with attributes, a parent chain, document order, rects and
 * computed style. The real selectors, visibility and focus behavior are checked in a browser.
 */
type Attrs = Record<string, string>;

class FakeEl {
  readonly children: FakeEl[] = [];
  parentElement: FakeEl | null = null;
  rects = 1;
  visibility = 'visible';
  doc!: FakeDoc;
  constructor(
    readonly tagName: string,
    readonly attrs: Attrs = {},
  ) {}
  get ownerDocument() {
    return this.doc;
  }
  getAttribute(name: string) {
    return name in this.attrs ? this.attrs[name] : null;
  }
  hasAttribute(name: string) {
    return name in this.attrs;
  }
  /** Only the selector the dialog asks about: the page's main region. */
  matches() {
    return this.tagName === 'MAIN' || this.attrs.role === 'main';
  }
  getClientRects() {
    return { length: this.rects };
  }
  add(child: FakeEl) {
    child.parentElement = this;
    child.doc = this.doc;
    this.children.push(child);
    return child;
  }
  descendants(): FakeEl[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  querySelectorAll() {
    // Stands in for the FOCUSABLE selector: anything interactive by tag, or with a tabindex.
    return this.descendants().filter(
      (el) =>
        ['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) ||
        el.hasAttribute('tabindex'),
    );
  }
  contains(other: unknown): boolean {
    return other === this || this.descendants().includes(other as FakeEl);
  }
  compareDocumentPosition(other: FakeEl) {
    const root = this.doc.root;
    const order = [root, ...root.descendants()];
    return order.indexOf(other) > order.indexOf(this) ? 4 : 2;
  }
  private readonly listeners = new Map<string, Set<(event: { target: FakeEl }) => void>>();
  addEventListener(type: string, listener: (event: { target: FakeEl }) => void) {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: (event: { target: FakeEl }) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  get isConnected(): boolean {
    for (let node: FakeEl | null = this; node; node = node.parentElement) {
      if (node === this.doc.root) return true;
    }
    return false;
  }
  /** Takes the element out of the page; focus that was on it falls back to the body. */
  remove() {
    const active = this.doc.activeElement;
    if (active && this.contains(active)) this.doc.activeElement = this.doc.body;
    this.parentElement?.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  /** Just what the code under test asks: an ancestor (or self) that is inert or aria-hidden. */
  closest(): FakeEl | null {
    for (let node: FakeEl | null = this; node; node = node.parentElement) {
      if (node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true') return node;
    }
    return null;
  }
  focus() {
    // A disabled or hidden element cannot take focus, like in a browser.
    if (this.hasAttribute('disabled')) return;
    this.doc.activeElement = this;
    // focusin bubbles: listeners on the ancestors see it.
    for (let node: FakeEl | null = this; node; node = node.parentElement) {
      node.listeners.get('focusin')?.forEach((listener) => listener({ target: this }));
    }
  }
}

class FakeDoc {
  activeElement: FakeEl | null = null;
  root = new FakeEl('DIV');
  body = new FakeEl('BODY');
  defaultView = { getComputedStyle: (el: FakeEl) => ({ visibility: el.visibility }) };
  constructor() {
    this.root.doc = this;
    this.body.doc = this;
  }
}

function build() {
  const doc = new FakeDoc();
  const container = doc.root.add(new FakeEl('DIV', { tabindex: '-1', role: 'dialog' }));
  const el = (tag: string, attrs: Attrs = {}, parent: FakeEl = container) =>
    parent.add(new FakeEl(tag, attrs));
  return { doc, container, el };
}

const asEl = (el: FakeEl) => el as unknown as HTMLElement;

function tab(shift = false) {
  return {
    key: 'Tab',
    shiftKey: shift,
    defaultPrevented: false,
    preventDefault: jest.fn(function (this: { defaultPrevented: boolean }) {
      this.defaultPrevented = true;
    }),
  } as unknown as KeyboardEvent;
}

describe('isTabbable and tabbableIn', () => {
  it('keeps enabled, visible controls and read-only fields; drops everything Tab cannot reach', () => {
    const { container, el } = build();
    const button = el('BUTTON');
    const input = el('INPUT');
    const readonly = el('INPUT', { readonly: '' });
    const disabled = el('BUTTON', { disabled: '' });
    const skipped = el('DIV', { tabindex: '-1' });
    const hiddenInput = el('INPUT', { type: 'hidden' });
    const hiddenAttr = el('BUTTON', { hidden: '' });
    const ariaHidden = el('BUTTON', { 'aria-hidden': 'true' });
    const inert = el('BUTTON', { inert: '' });
    const noBox = el('BUTTON');
    noBox.rects = 0;
    const invisible = el('BUTTON');
    invisible.visibility = 'hidden';
    const inHiddenParent = el('BUTTON', {}, el('DIV', { 'aria-hidden': 'true' }));
    const inInertParent = el('BUTTON', {}, el('DIV', { inert: '' }));
    const inHiddenAttrParent = el('BUTTON', {}, el('DIV', { hidden: '' }));
    const reachable = el('DIV', { tabindex: '0' });
    const ariaHiddenFalse = el('BUTTON', { 'aria-hidden': 'false' });

    expect(tabbableIn(asEl(container))).toEqual([
      button,
      input,
      readonly,
      reachable,
      ariaHiddenFalse,
    ]);
    for (const dropped of [
      disabled,
      skipped,
      hiddenInput,
      hiddenAttr,
      ariaHidden,
      inert,
      noBox,
      invisible,
      inHiddenParent,
      inInertParent,
      inHiddenAttrParent,
    ]) {
      expect(isTabbable(asEl(dropped), asEl(container))).toBe(false);
    }
  });
});

describe('wrapTab', () => {
  function dialog(...tags: string[]) {
    const ctx = build();
    const items = tags.map((tag) => ctx.el(tag));
    return { ...ctx, items };
  }

  it('wraps from the last element to the first, even when the last is a text field', () => {
    const { doc, container, items } = dialog('BUTTON', 'INPUT', 'INPUT');
    doc.activeElement = items[2];
    const event = tab();
    expect(wrapTab(event, asEl(container))).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(items[0]);
  });

  it('wraps Shift+Tab from the first element to the last, even when the first is a text field', () => {
    const { doc, container, items } = dialog('INPUT', 'INPUT', 'BUTTON');
    doc.activeElement = items[0];
    expect(wrapTab(tab(true), asEl(container))).toBe(true);
    expect(doc.activeElement).toBe(items[2]);
  });

  it('moves to the next and previous element in between (never left to the browser)', () => {
    const { doc, container, items } = dialog('BUTTON', 'INPUT', 'BUTTON');
    doc.activeElement = items[1];
    const forward = tab();
    expect(wrapTab(forward, asEl(container))).toBe(true);
    expect(forward.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(items[2]);
    expect(wrapTab(tab(true), asEl(container))).toBe(true);
    expect(doc.activeElement).toBe(items[1]);
  });

  it('pulls focus that is outside, on the body or on the dialog itself back in', () => {
    const { doc, container, items } = dialog('BUTTON', 'INPUT', 'BUTTON');
    doc.activeElement = doc.body;
    wrapTab(tab(), asEl(container));
    expect(doc.activeElement).toBe(items[0]);
    doc.activeElement = doc.body;
    wrapTab(tab(true), asEl(container));
    expect(doc.activeElement).toBe(items[2]);
    doc.activeElement = container;
    wrapTab(tab(), asEl(container));
    expect(doc.activeElement).toBe(items[0]);
  });

  it('skips disabled, hidden, aria-hidden and inert elements, also at the ends', () => {
    const { doc, container, el } = build();
    el('BUTTON', { disabled: '' });
    const first = el('INPUT');
    const hidden = el('BUTTON', { 'aria-hidden': 'true' });
    const last = el('INPUT');
    el('BUTTON', { inert: '' });
    doc.activeElement = last;
    wrapTab(tab(), asEl(container));
    expect(doc.activeElement).toBe(first);
    wrapTab(tab(true), asEl(container));
    expect(doc.activeElement).toBe(last);
    expect(hidden).not.toBe(doc.activeElement);
  });

  it('while saving (read-only fields, disabled buttons) the loop runs over the fields and never leaves', () => {
    const { doc, container, el } = build();
    el('BUTTON', { disabled: '' }); // Close
    const name = el('INPUT', { readonly: '' });
    const description = el('TEXTAREA', { readonly: '' });
    el('BUTTON', { disabled: '' }); // Cancel
    el('BUTTON', { disabled: '' }); // Create trip
    doc.activeElement = description;
    wrapTab(tab(), asEl(container));
    expect(doc.activeElement).toBe(name);
    wrapTab(tab(true), asEl(container));
    expect(doc.activeElement).toBe(description);
  });

  it('keeps focus on the dialog when nothing at all can take it, and cancels the key', () => {
    const { doc, container, el } = build();
    el('BUTTON', { disabled: '' });
    doc.activeElement = doc.body;
    const event = tab();
    expect(wrapTab(event, asEl(container))).toBe(true);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(doc.activeElement).toBe(container);
    // Shift+Tab as well.
    doc.activeElement = doc.body;
    wrapTab(tab(true), asEl(container));
    expect(doc.activeElement).toBe(container);
  });

  it('continues from an element Tab skips (it became disabled, or has tabindex -1)', () => {
    const { doc, container, el } = build();
    const a = el('BUTTON');
    const skipped = el('DIV', { tabindex: '-1' });
    const b = el('BUTTON');
    doc.activeElement = skipped;
    wrapTab(tab(), asEl(container));
    expect(doc.activeElement).toBe(b);
    doc.activeElement = skipped;
    wrapTab(tab(true), asEl(container));
    expect(doc.activeElement).toBe(a);
  });

  it('ignores other keys and keys that were already handled', () => {
    const { container } = dialog('BUTTON');
    expect(wrapTab({ key: 'a' } as KeyboardEvent, asEl(container))).toBe(false);
    expect(wrapTab({ key: 'Tab', defaultPrevented: true } as KeyboardEvent, asEl(container))).toBe(
      false,
    );
  });
});

describe('focusInitial', () => {
  it('focuses the first form control rather than the Close button', () => {
    const { doc, container, el } = build();
    el('BUTTON');
    const input = el('INPUT');
    focusInitial(asEl(container));
    expect(doc.activeElement).toBe(input);
  });

  it('falls back to the first control, then to the dialog itself', () => {
    const one = build();
    const button = one.el('BUTTON');
    focusInitial(asEl(one.container));
    expect(one.doc.activeElement).toBe(button);

    const none = build();
    none.el('BUTTON', { disabled: '' });
    focusInitial(asEl(none.container));
    expect(none.doc.activeElement).toBe(none.container);
  });
});

/** The stack: one window listener (capture phase) serving every open dialog, topmost first. */
describe('useWebDialog on the web', () => {
  const original = Platform.OS;
  const realWindow = (globalThis as { window?: unknown }).window;
  let target: EventTarget;

  beforeEach(() => {
    Platform.OS = 'web';
    target = new EventTarget();
    (globalThis as { window?: unknown }).window = target;
  });
  afterEach(async () => {
    // Unmount while the fake window is still there: the listener is removed from it.
    await cleanup();
    Platform.OS = original;
    (globalThis as { window?: unknown }).window = realWindow;
  });

  function Dialog({
    name,
    log,
    locked = false,
  }: {
    name: string;
    log: string[];
    locked?: boolean;
  }) {
    const ref = useRef<ComponentRef<typeof View>>(null);
    useWebDialog(ref, { onEscape: () => log.push(name), locked });
    return <View ref={ref} />;
  }

  async function press(key: string, usedByAControl = false) {
    const event = new Event('keydown', { cancelable: true });
    Object.assign(event, { key });
    target.dispatchEvent(event);
    if (usedByAControl) event.preventDefault();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return event;
  }

  it('listens once, on window, in the capture phase, however many dialogs are open', async () => {
    const add = jest.spyOn(target, 'addEventListener');
    const log: string[] = [];
    await render(
      <>
        <Dialog name="a" log={log} />
        <Dialog name="b" log={log} />
      </>,
    );
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith('keydown', expect.any(Function), { capture: true });
  });

  it('only the topmost dialog (the last opened) handles Escape', async () => {
    const log: string[] = [];
    const view = await render(<Dialog name="lower" log={log} />);
    await view.rerender(
      <>
        <Dialog name="lower" log={log} />
        <Dialog name="upper" log={log} />
      </>,
    );
    await press('Escape');
    expect(log).toEqual(['upper']);

    // Closing the upper one gives the keyboard back to the lower one.
    await view.rerender(<Dialog name="lower" log={log} />);
    await press('Escape');
    expect(log).toEqual(['upper', 'lower']);
  });

  it('an Escape that a control inside already used (preventDefault) closes nothing', async () => {
    const log: string[] = [];
    await render(<Dialog name="a" log={log} />);
    await press('Escape', true);
    expect(log).toEqual([]);
    await press('Escape');
    expect(log).toEqual(['a']);
  });

  it('a locked dialog ignores Escape and does not hand it to the one below', async () => {
    const log: string[] = [];
    const view = await render(
      <>
        <Dialog name="lower" log={log} />
        <Dialog name="upper" log={log} locked />
      </>,
    );
    await press('Escape');
    expect(log).toEqual([]);
    await view.rerender(
      <>
        <Dialog name="lower" log={log} />
        <Dialog name="upper" log={log} />
      </>,
    );
    await press('Escape');
    expect(log).toEqual(['upper']);
  });

  it('ignores Escape that ends an IME composition and other keys', async () => {
    const log: string[] = [];
    await render(<Dialog name="a" log={log} />);
    const event = new Event('keydown', { cancelable: true });
    Object.assign(event, { key: 'Escape', isComposing: true });
    target.dispatchEvent(event);
    await press('Enter');
    expect(log).toEqual([]);
  });

  it('removes the listener when the last dialog closes, and drops a pending Escape', async () => {
    const remove = jest.spyOn(target, 'removeEventListener');
    const log: string[] = [];
    const view = await render(<Dialog name="a" log={log} />);
    const event = new Event('keydown', { cancelable: true });
    Object.assign(event, { key: 'Escape' });
    target.dispatchEvent(event);
    await view.unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(remove).toHaveBeenCalledWith('keydown', expect.any(Function), { capture: true });
    expect(log).toEqual([]);
    await press('Escape');
    expect(log).toEqual([]);
  });
});

/**
 * Focus when a dialog opened over another one closes (the discard question over the New trip
 * form). The fake DOM stands in for the page; a real browser run covers the same flow end to end.
 */
describe('focus restoration with nested dialogs', () => {
  const original = Platform.OS;
  const realWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    jest.useFakeTimers();
    Platform.OS = 'web';
    (globalThis as { window?: unknown }).window = new EventTarget();
  });
  afterEach(async () => {
    await cleanup();
    jest.useRealTimers();
    Platform.OS = original;
    (globalThis as { window?: unknown }).window = realWindow;
  });

  function FakeDialog({
    container,
    restoreTo,
    enabled,
  }: {
    container: FakeEl;
    restoreTo?: FakeEl | null;
    enabled?: boolean;
  }) {
    const ref = useRef<unknown>(container);
    useWebDialog(ref, {
      onEscape: () => {},
      locked: false,
      restoreTo: restoreTo as unknown as HTMLElement | null,
      enabled,
    });
    return null;
  }
  const settleTimers = () =>
    act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });

  /** A page with an outside button, a "form" dialog (under) and an alert dialog (over). */
  function page() {
    const doc = new FakeDoc();
    const outside = doc.root.add(new FakeEl('BUTTON'));
    const under = doc.root.add(new FakeEl('DIV', { tabindex: '-1', role: 'dialog' }));
    const over = doc.root.add(new FakeEl('DIV', { tabindex: '-1', role: 'alertdialog' }));
    const field = under.add(new FakeEl('INPUT'));
    const cancel = under.add(new FakeEl('BUTTON'));
    const create = under.add(new FakeEl('BUTTON'));
    const keep = over.add(new FakeEl('BUTTON'));
    over.add(new FakeEl('BUTTON'));
    const tree = (withOver: boolean, opener: FakeEl | null = null) => (
      <>
        <FakeDialog container={under} />
        {withOver ? <FakeDialog container={over} restoreTo={opener} /> : null}
      </>
    );
    return { doc, outside, under, over, field, cancel, create, keep, tree };
  }

  it('goes back to the element that had focus in the dialog beneath', async () => {
    const p = page();
    const view = await render(p.tree(false));
    p.cancel.focus();
    await view.rerender(p.tree(true, p.cancel));
    expect(p.doc.activeElement).toBe(p.keep); // initial focus is inside the alert
    p.doc.activeElement = p.doc.body; // what the browser does when the focused node goes away
    await view.rerender(p.tree(false));
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.cancel);
  });

  it('does so even when nothing had focus at the time the alert was requested (backdrop press)', async () => {
    const p = page();
    const view = await render(p.tree(false));
    p.field.focus(); // typed something
    p.doc.activeElement = p.doc.body; // the backdrop press: focus went to the body
    // The alert was requested with no opener, and the dashboard button is the last outside focus.
    await view.rerender(p.tree(true, null));
    p.doc.activeElement = p.doc.body;
    await view.rerender(p.tree(false));
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.field);
  });

  it('never sends focus to the outside opener while a dialog remains beneath', async () => {
    const p = page();
    const view = await render(p.tree(false));
    p.create.focus();
    await view.rerender(p.tree(true, p.outside));
    p.doc.activeElement = p.doc.body;
    await view.rerender(p.tree(false));
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.create);
    expect(p.doc.activeElement).not.toBe(p.outside);
  });

  it('falls back to the first tabbable control when the last-focused one is gone or unusable', async () => {
    const p = page();
    const view = await render(p.tree(false));
    p.cancel.focus();
    await view.rerender(p.tree(true));
    p.doc.activeElement = p.doc.body;
    p.cancel.remove(); // unmounted while the alert was open
    await view.rerender(p.tree(false));
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.field);

    const q = page();
    const again = await render(q.tree(false));
    q.create.focus();
    await again.rerender(q.tree(true));
    q.doc.activeElement = q.doc.body;
    q.create.attrs.disabled = ''; // still there, but Tab cannot reach it any more
    await again.rerender(q.tree(false));
    await settleTimers();
    expect(q.doc.activeElement).toBe(q.field);
  });

  it('falls back to the dialog itself when it has nothing tabbable', async () => {
    const p = page();
    const view = await render(p.tree(false));
    p.field.focus();
    await view.rerender(p.tree(true));
    p.doc.activeElement = p.doc.body;
    for (const el of [p.field, p.cancel, p.create]) el.remove();
    await view.rerender(p.tree(false));
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.under);
  });

  it('a dialog with no other dialog beneath gives focus back to the page opener', async () => {
    const p = page();
    const view = await render(<FakeDialog container={p.under} restoreTo={p.outside} />);
    expect(p.doc.activeElement).toBe(p.field);
    p.doc.activeElement = p.doc.body;
    await view.rerender(<></>);
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.outside);
  });

  it('when both dialogs close together, focus ends on the page opener, not in a dialog that is gone', async () => {
    const p = page();
    const view = await render(
      <>
        <FakeDialog container={p.under} restoreTo={p.outside} />
        <FakeDialog container={p.over} restoreTo={p.cancel} />
      </>,
    );
    p.doc.activeElement = p.doc.body;
    await view.rerender(<></>);
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.outside);
  });

  it('focus left on the dimmed backdrop of the closed dialog (aria-hidden) is not "the user moving on"', async () => {
    const p = page();
    const backdrop = p.doc.root.add(new FakeEl('DIV', { 'aria-hidden': 'true', tabindex: '-1' }));
    const view = await render(p.tree(false));
    p.cancel.focus();
    await view.rerender(p.tree(true));
    backdrop.focus(); // pressing the backdrop to dismiss the alert focused it
    await view.rerender(p.tree(false));
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.cancel);
  });

  it('focus parked on the page main region (a screen shield) is not "the user moving on" either', async () => {
    const p = page();
    const main = p.doc.root.add(new FakeEl('DIV', { role: 'main', tabindex: '-1' }));
    const view = await render(p.tree(false));
    p.cancel.focus();
    await view.rerender(p.tree(true));
    main.focus(); // the screen behind became current again and parked the focus on its main region
    await view.rerender(p.tree(false));
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.cancel);
  });

  it('but focus the user put on a real control elsewhere is left alone', async () => {
    const p = page();
    const view = await render(p.tree(false));
    p.cancel.focus();
    await view.rerender(p.tree(true));
    p.outside.focus();
    await view.rerender(p.tree(false));
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.outside);
  });

  it('a dialog switched off (enabled=false) while still mounted hands focus back and leaves the stack', async () => {
    const p = page();
    const view = await render(p.tree(false));
    p.create.focus();
    await view.rerender(p.tree(true));
    // The dialog is answered and fades out: focus is still on its button (the browser only takes
    // it away from the now inert element at its next rendering step).
    expect(p.doc.activeElement).toBe(p.keep);
    await view.rerender(
      <>
        <FakeDialog container={p.under} />
        <FakeDialog container={p.over} enabled={false} />
      </>,
    );
    await settleTimers();
    expect(p.doc.activeElement).toBe(p.create);
  });
});
