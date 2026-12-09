import { act, useRef, useState, type ComponentRef } from 'react';
import { Pressable, Text, View } from 'react-native';

import { click, focus, focused, mount, named, press, unmount } from '@/test/dom';

import { trackFocus } from '../webDialog';

import { BottomSheet } from './BottomSheet';
import { UnderlineTabs } from './UnderlineTabs';

/** The navigation's keyboard and focus behaviour, as react-native-web renders it in a real DOM. */

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

// jsdom lays nothing out: every element counts as rendered, as it would be in a browser.
let restoreRects: () => void;
let stopTracking: () => void;
beforeEach(() => {
  const real = HTMLElement.prototype.getClientRects;
  HTMLElement.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  restoreRects = () => {
    HTMLElement.prototype.getClientRects = real;
  };
  // The app's root does this: it remembers what had focus before a dialog opened.
  stopTracking = trackFocus();
});
afterEach(async () => {
  await unmount();
  stopTracking();
  restoreRects();
});

function Sheet() {
  const [open, setOpen] = useState(false);
  const first = useRef<ComponentRef<typeof View>>(null);
  return (
    <>
      <Pressable role="button" aria-label="More" onPress={() => setOpen(true)} />
      <Pressable role="button" aria-label="Behind" onPress={() => {}} />
      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        title="More"
        initialFocus={first}
        testID="sheet"
      >
        <Pressable ref={first} role="button" aria-label="Checklists" onPress={() => {}}>
          <Text>Checklists</Text>
        </Pressable>
        <Pressable role="button" aria-label="Members" onPress={() => {}}>
          <Text>Members</Text>
        </Pressable>
      </BottomSheet>
    </>
  );
}

/**
 * Escape is decided a tick later, and focus goes back over a few ticks once the page behind is no
 * longer inert: waits (up to a second) until the sheet is gone and the focus is back on More.
 */
async function settle() {
  for (let waited = 0; waited < 1000; waited += 20) {
    if (!sheet() && focused() === 'More') return;
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
}
const sheet = () => document.querySelector('[data-testid="sheet"]');
const openSheet = async () => {
  await focus(named('More'));
  await click(named('More'));
};

describe('BottomSheet on the web', () => {
  it('is a modal dialog in the body, named by its heading, focused on its first choice', async () => {
    await mount(<Sheet />);
    await openSheet();
    const dialog = sheet()!;
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const title = document.getElementById(dialog.getAttribute('aria-labelledby') ?? '');
    expect(title?.textContent).toBe('More');
    // Above the page and its transforms: a direct child of the body, not of the app's container.
    expect(dialog.closest('body > div:not(:first-child)')).not.toBeNull();
    expect(focused()).toBe('Checklists');
  });

  it('closes on Escape and gives the focus back to what opened it', async () => {
    await mount(<Sheet />);
    await openSheet();
    await press(document.activeElement!, 'Escape');
    await settle();
    expect(sheet()).toBeNull();
    expect(focused()).toBe('More');
  });

  it('closes with Close and with the backdrop, giving the focus back each time', async () => {
    await mount(<Sheet />);
    await openSheet();
    await click(named('Close'));
    expect(sheet()).toBeNull();
    await settle();
    expect(focused()).toBe('More');

    await openSheet();
    await click(document.querySelector<HTMLElement>('[data-testid="sheet-backdrop"]')!);
    expect(sheet()).toBeNull();
    await settle();
    expect(focused()).toBe('More');
  });

  it('keeps Tab inside the sheet', async () => {
    await mount(<Sheet />);
    await openSheet();
    await focus(named('Members'));
    await press(document.activeElement!, 'Tab');
    // Past the last control the focus comes back round to the sheet's first one (Close).
    expect(focused()).toBe('Close');
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(focused()).toBe('Members');
  });
});

function Tabs({ onChange = () => {} }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState('overview');
  return (
    <UnderlineTabs
      label="Trip sections"
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
      options={[
        { value: 'overview', label: 'Overview' },
        { value: 'itinerary', label: 'Itinerary' },
        { value: 'members', label: 'Members' },
      ]}
    />
  );
}

describe('UnderlineTabs on the web', () => {
  const tabs = () => Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]'));
  const tabStops = () => tabs().filter((tab) => tab.tabIndex === 0);

  it('is a named tab list with one tab stop, on the selected tab', async () => {
    await mount(<Tabs />);
    expect(document.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe(
      'Trip sections',
    );
    expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(tabStops()).toEqual([tabs()[0]]);
  });

  it('moves along with the arrows, Home and End, and shows a tab with Enter or Space', async () => {
    const onChange = jest.fn();
    await mount(<Tabs onChange={onChange} />);
    await focus(tabs()[0]);
    await press(document.activeElement!, 'ArrowRight');
    expect(document.activeElement?.textContent).toBe('Itinerary');
    await press(document.activeElement!, 'End');
    expect(document.activeElement?.textContent).toBe('Members');
    await press(document.activeElement!, 'ArrowRight'); // round to the first
    expect(document.activeElement?.textContent).toBe('Overview');
    await press(document.activeElement!, 'ArrowLeft');
    await press(document.activeElement!, ' ');
    expect(onChange).toHaveBeenLastCalledWith('members');
    expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
    expect(tabStops()).toEqual([tabs()[2]]);
    await press(document.activeElement!, 'Home');
    await press(document.activeElement!, 'Enter');
    expect(onChange).toHaveBeenLastCalledWith('overview');
  });
});
