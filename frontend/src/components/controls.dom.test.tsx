import { act, useState } from 'react';

import { click, focus, focused, mount, named, press, unmount } from '@/test/dom';
import { MOTION_CSS } from '@/theme';

import { Button } from './Button';
import { ChipGroup } from './ChipGroup';
import { IconButton } from './IconButton';
import { SectionHeader } from './SectionHeader';
import { TextField } from './TextField';
import { FOCUS_RING_CSS, useFocusRingStyles } from './web/focusRingCss';
import { usePageTitle } from './web/pageTitle';
import { SkipLink } from './web/SkipLink';

/**
 * What react-native-web actually puts in a DOM for the shared controls. jsdom does not take the
 * focus from an element that becomes disabled, as a browser does: "keeps the focus" rests on the
 * element not being disabled, which is asserted beside it.
 */

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

afterEach(unmount);

describe('TextField', () => {
  const described = (input: Element, attribute: string) =>
    document.getElementById(input.getAttribute(attribute) ?? '')?.textContent;

  it('ties label, error and hint to their own input, and says which one is invalid', async () => {
    await mount(
      <>
        <TextField label="Email" error="Enter your email." />
        <TextField label="Name" hint="As on your passport." />
      </>,
    );
    const [email, name] = Array.from(document.querySelectorAll('input'));
    expect(described(email, 'aria-labelledby')).toBe('Email');
    expect(described(email, 'aria-describedby')).toBe('Enter your email.');
    expect(described(name, 'aria-describedby')).toBe('As on your passport.');
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(name.hasAttribute('aria-invalid')).toBe(false);
    expect(email.getAttribute('aria-describedby')).not.toBe(name.getAttribute('aria-describedby'));
  });
});

describe('Button while it works', () => {
  it.each([false, true])(
    'keeps the focus, says it is busy and ignores click, Enter and Space (disabled too: %s)',
    async (disabled) => {
      const onPress = jest.fn();
      const view = await mount(<Button label="Save" onPress={onPress} />);
      const button = named('Save') as HTMLButtonElement;
      await focus(button);
      await press(button, 'Enter');
      expect(onPress).toHaveBeenCalledTimes(1);

      await view.rerender(<Button label="Save" onPress={onPress} loading disabled={disabled} />);
      onPress.mockClear();
      await click(button);
      await press(button, 'Enter');
      await press(button, ' ');

      expect(onPress).not.toHaveBeenCalled();
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(document.activeElement).toBe(button);
    },
  );

  it.each([
    ['Button', (off: boolean) => <Button label="Go" inactive={off} onPress={() => {}} />],
    [
      'IconButton',
      (off: boolean) => <IconButton icon="close" label="Go" inactive={off} onPress={() => {}} />,
    ],
  ])('an inactive %s stays focusable and is usable again afterwards', async (_, element) => {
    const view = await mount(element(false));
    const button = named('Go') as HTMLButtonElement;
    await focus(button);
    await view.rerender(element(true));
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);

    await view.rerender(element(false));
    expect(button.hasAttribute('aria-disabled')).toBe(false);
  });
});

describe('tabs and radio groups from the keyboard', () => {
  const values = ['a', 'b', 'c'];
  const changes: string[] = [];

  function Group({ kind }: { kind: 'tabs' | 'segmented' }) {
    const [value, setValue] = useState('a');
    return (
      <ChipGroup
        label="Group"
        kind={kind}
        value={value}
        onChange={(next) => {
          changes.push(next);
          setValue(next);
        }}
        options={values.map((v) => ({ value: v, label: v }))}
      />
    );
  }
  const stops = () => values.map((v) => named(v).getAttribute('tabindex'));
  const move = (key: string) => press(document.activeElement!, key);

  beforeEach(() => {
    changes.length = 0;
  });

  it('arrows move between tabs without choosing; Space and Enter choose', async () => {
    await mount(<Group kind="tabs" />);
    await focus(named('a'));
    expect(stops()).toEqual(['0', '-1', '-1']);

    await move('ArrowRight');
    expect(focused()).toBe('b');
    await move('End');
    expect(focused()).toBe('c');
    expect(changes).toEqual([]);

    await move(' ');
    expect(changes).toEqual(['c']);
    expect(stops()).toEqual(['-1', '-1', '0']);
    expect(named('c').getAttribute('aria-selected')).toBe('true');

    await focus(named('b'));
    await move('Enter');
    expect(changes).toEqual(['c', 'b']);
  });

  it('arrows choose in a radio group, wrapping, and leave browser shortcuts alone', async () => {
    await mount(<Group kind="segmented" />);
    await focus(named('a'));
    await move('ArrowLeft');
    expect(focused()).toBe('c');
    expect(changes).toEqual(['c']);
    expect(named('c').getAttribute('role')).toBe('radio');
    expect(named('c').getAttribute('aria-checked')).toBe('true');

    const shortcut = new KeyboardEvent('keydown', {
      key: 'ArrowLeft',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      named('c').dispatchEvent(shortcut);
    });
    expect(shortcut.defaultPrevented).toBe(false);
    expect(changes).toEqual(['c']);
  });
});

describe('skip link', () => {
  it.each(['Enter', ' '])('moves the focus to the main content with %j', async (key) => {
    await mount(
      <>
        <SkipLink />
        <div role="main">Content</div>
      </>,
    );
    const main = document.querySelector<HTMLElement>('[role="main"]')!;
    // jsdom has no layout: say that the content is on screen.
    main.getClientRects = () => [{}] as unknown as DOMRectList;
    const link = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Skip to main content'),
    )!;
    await focus(link);
    await press(link, key);
    expect(document.activeElement).toBe(main);
  });
});

describe('focus ring', () => {
  function Ring() {
    useFocusRingStyles();
    return null;
  }

  it('is added to the page once, with the motion tokens, and taken away with it', async () => {
    await mount(<Ring />);
    const added = () =>
      Array.from(document.head.querySelectorAll('style')).filter(
        (style) => style.textContent === FOCUS_RING_CSS + MOTION_CSS,
      );
    expect(added()).toHaveLength(1);
    await unmount();
    expect(added()).toHaveLength(0);
  });

  it('has no specificity, applies to keyboard focus only, and has inset variants', () => {
    // jsdom does not apply the cascade, so the rules are checked as text.
    const rules = FOCUS_RING_CSS.trim().split('\n');
    expect(rules).toHaveLength(4);
    // The last one leaves text inputs to draw their own ring.
    expect(rules[3]).toContain('(input, textarea)');
    expect(rules[3]).toContain('outline: none');
    for (const rule of rules) expect(rule).toMatch(/^:where\(.+\):where\(:focus-visible\) \{/);
    expect(rules[0]).toContain('outline-offset: 2px');
    expect(rules[1]).toContain('[role="menuitem"]');
    expect(rules[2]).toContain('[data-focus="inset"]');
    expect(rules[1]).toContain('outline-offset: -3px');
    expect(rules[2]).toContain('outline-offset: -3px');
  });
});

describe('section header', () => {
  it('is a level 2 heading that can take the focus from code but is no tab stop', async () => {
    const ref: { current: unknown } = { current: null };
    await mount(
      <SectionHeader
        title="Invitations"
        ref={(node) => {
          ref.current = node;
        }}
      />,
    );
    expect(document.querySelector('h2')?.textContent).toBe('Invitations');
    const target = ref.current as HTMLElement;
    expect(target.getAttribute('tabindex')).toBe('-1');
    await focus(target);
    expect(document.activeElement).toBe(target);
  });
});

describe('page title hook in a real document', () => {
  function Title({ path }: { path: string }) {
    usePageTitle(path);
    return null;
  }

  // The names stored per history entry, which the tab shows, are modelled in `pageTitle.test.ts`:
  // jsdom keeps none. Here only the writes to the document are seen.
  it('writes the title after a moment, and again on popstate', async () => {
    jest.useFakeTimers();
    try {
      const view = await mount(<Title path="/profile" />);
      await act(async () => void jest.advanceTimersByTime(1));
      expect(document.title).toBe('Profile | TripSync');

      await view.rerender(<Title path="/trips/new" />);
      await act(async () => void jest.advanceTimersByTime(1));
      expect(document.title).toBe('New trip | TripSync');

      document.title = 'stale';
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
        jest.advanceTimersByTime(1);
      });
      expect(document.title).toBe('New trip | TripSync');
    } finally {
      jest.useRealTimers();
    }
  });
});
