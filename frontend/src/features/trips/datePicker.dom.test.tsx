import { act } from 'react';

import { click, focused, mount, named, press, unmount } from '@/test/dom';

import { DatePickerPanel } from './DateField';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

afterEach(unmount);

const panel = (props: Partial<Parameters<typeof DatePickerPanel>[0]> = {}) => (
  <DatePickerPanel
    label="check-in date"
    value=""
    min={{ y: 1900, m: 1, d: 1 }}
    max={{ y: 2200, m: 12, d: 31 }}
    openAt={{ y: 2099, m: 3, d: 12 }}
    onSelect={() => {}}
    onClose={() => {}}
    {...props}
  />
);
const trip = {
  start: { y: 2099, m: 3, d: 12 },
  end: { y: 2099, m: 3, d: 14 },
  label: 'Trip dates',
};

it('starts the keyboard on the relevant day and moves on from there', async () => {
  const onSelect = jest.fn();
  await mount(panel({ focusOpenAt: true, highlight: trip, onSelect }));
  expect(focused()).toBe('Thursday 12 March 2099, trip dates');
  await press(document.activeElement!, 'ArrowRight');
  expect(focused()).toBe('Friday 13 March 2099, trip dates');
  expect(onSelect).not.toHaveBeenCalled();
  // The day after the trip is not marked.
  expect(named('Sunday 15 March 2099')).toBeTruthy();
});

it('keeps to the first day of the month for forms that do not ask otherwise', async () => {
  await mount(panel());
  expect(focused()).toBe('Sunday 1 March 2099');
});

it('prefers the date already there, also outside the marked days', async () => {
  await mount(panel({ value: '2099-05-20', focusOpenAt: true, highlight: trip }));
  expect(focused()).toBe('Wednesday 20 May 2099, selected');
});

describe('scrolling on opening', () => {
  const calls: string[] = [];
  const original = {
    observer: window.ResizeObserver,
    scroll: Element.prototype.scrollIntoView,
    focus: HTMLElement.prototype.focus,
  };
  let resize: () => Promise<void>;

  beforeAll(() => {
    // jsdom has no layout: react-native-web's measuring is driven by hand.
    window.ResizeObserver = class {
      constructor(callback: (entries: { target: Element }[]) => void) {
        resize = () =>
          act(async () => {
            callback([{ target: document.querySelector('[role="group"]')! }]);
            await new Promise((done) => setTimeout(done, 20));
          });
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Element.prototype.scrollIntoView = function (this: Element, options) {
      calls.push(`scroll ${this.getAttribute('aria-label')} ${JSON.stringify(options)}`);
    };
    HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
      calls.push(`focus ${this.getAttribute('aria-label')} ${JSON.stringify(options)}`);
      original.focus.call(this, options);
    };
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 320 });
  });
  afterAll(() => {
    window.ResizeObserver = original.observer;
    Element.prototype.scrollIntoView = original.scroll;
    HTMLElement.prototype.focus = original.focus;
    delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
  });

  it('shows the panel from the top, then the focused day, once measured', async () => {
    await mount(panel({ value: '2099-03-30' }));
    expect(calls).toEqual(['focus Monday 30 March 2099, selected {"preventScroll":true}']);
    calls.length = 0;
    await resize();
    expect(calls).toEqual([
      'scroll Calendar for check-in date {"block":"nearest"}',
      'scroll Monday 30 March 2099, selected {"block":"nearest"}',
    ]);
    // Changing month or being measured again moves nothing.
    calls.length = 0;
    await click(named('Next month'));
    await resize();
    expect(calls).toEqual([]);
  });
});

it('says why days are off', async () => {
  await mount(panel({ note: 'Not before check-in.' }));
  expect(document.body.textContent).toContain('Not before check-in.');
});
