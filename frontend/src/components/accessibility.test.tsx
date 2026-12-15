import { cleanup, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { createRef, useState, type ComponentRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { Button } from './Button';
import { ChipGroup } from './ChipGroup';
import { IconButton } from './IconButton';
import { TextField } from './TextField';
import { useRovingFocus } from './useRovingFocus';
import { focusMain, SkipLink } from './web/SkipLink';
import { pageTitle } from './web/pageTitle';

/**
 * The names, states and keys of the shared controls. The test renderer shows the props handed to
 * the host views, not a DOM: what a browser and a screen reader make of them is checked by hand.
 */

const os = Platform.OS;
afterEach(async () => {
  await cleanup();
  Platform.OS = os;
});

const input = (name: string) => screen.getByLabelText(name, { includeHiddenElements: true });
/**
 * Whether the element itself is still enabled, which on the web is what lets it keep the focus.
 * `Pressable` never hands `disabled` to the host view, so asking for that prop would prove nothing.
 */
const takesPresses = (element: { props: Record<string, any> }) =>
  element.props.onStartShouldSetResponder() as boolean;

/** The element carrying this id. */
const byId = (id: string) => {
  // Without an id there is nothing to find: never match an element that has none either.
  expect(id).toEqual(expect.any(String));
  const found = screen.container.queryAll((node) => node.props.id === id);
  expect(found).toHaveLength(1);
  return found[0];
};

describe('TextField associations', () => {
  const fields = (
    <>
      <TextField label="Email" error="Enter your email." />
      <TextField label="Password" hint="At least 8 characters." />
      <TextField label="Notes" />
    </>
  );

  it('ties the label, the error and the hint to their own input on the web', async () => {
    Platform.OS = 'web';
    await render(fields);
    const email = input('Email').props;
    const password = input('Password').props;

    expect(byId(email['aria-labelledby'])).toHaveTextContent('Email');
    expect(byId(email['aria-describedby'])).toHaveTextContent('Enter your email.');
    expect(byId(password['aria-describedby'])).toHaveTextContent('At least 8 characters.');
    expect(email['aria-invalid']).toBe(true);
    expect(password['aria-invalid']).toBeUndefined();
    expect(input('Notes').props['aria-describedby']).toBeUndefined();

    const ids = [
      email['aria-labelledby'],
      email['aria-describedby'],
      password['aria-labelledby'],
      password['aria-describedby'],
      input('Notes').props['aria-labelledby'],
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps the hint for native screen readers and adds no web attributes there', async () => {
    await render(fields);
    expect(input('Email').props.accessibilityHint).toBe('Enter your email.');
    expect(input('Email').props['aria-describedby']).toBeUndefined();
    expect(input('Email').props['aria-labelledby']).toBeUndefined();
  });
});

describe('Button', () => {
  // `userEvent` presses through the element's own handlers, as a finger does. `fireEvent.press`
  // would climb to the component's `onPress` prop when the element has none.
  const press = (element: Parameters<typeof fireEvent.press>[0]) =>
    userEvent.setup().press(element);

  it('is pressable when idle', async () => {
    const onPress = jest.fn();
    await render(<Button label="Save" onPress={onPress} />);
    await press(screen.getByRole('button', { name: 'Save' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'ignores presses while loading and says it is busy (caller also disables: %s)',
    async (disabled) => {
      const onPress = jest.fn();
      await render(<Button label="Save" loading disabled={disabled} onPress={onPress} />);
      const button = screen.getByRole('button', { name: 'Save' });

      expect(button).toBeBusy();
      expect(button).toBeDisabled();
      expect(takesPresses(button)).toBe(true);
      await press(button);
      await press(button);
      expect(onPress).not.toHaveBeenCalled();
    },
  );

  it('really disables the element when disabled and not loading', async () => {
    await render(<Button label="Save" disabled />);
    expect(takesPresses(screen.getByRole('button', { name: 'Save' }))).toBe(false);
  });

  it.each([
    ['a loading Button', <Button key="b" label="Go" loading disabled />],
    [
      'an inactive IconButton',
      <IconButton key="i" icon="close" label="Go" inactive onPress={() => {}} />,
    ],
    ['a busy IconButton', <IconButton key="y" icon="close" label="Go" busy onPress={() => {}} />],
  ])('tells the web that %s is unavailable without disabling it', async (_, element) => {
    Platform.OS = 'web';
    // Host views here are not DOM elements: give them the one method the hook needs.
    const setAttribute = jest.fn();
    const probe: { current: object | null } = { current: null };
    const first = await render(
      <View
        ref={(node) => {
          probe.current ??= node;
        }}
      />,
    );
    const prototype = Object.getPrototypeOf(probe.current) as { setAttribute?: unknown };
    await first.unmount();
    prototype.setAttribute = setAttribute;
    try {
      await render(element);
      expect(setAttribute).toHaveBeenCalledWith('aria-disabled', 'true');
    } finally {
      await cleanup();
      delete prototype.setAttribute;
    }
  });

  it('acts once per press until the caller says it is running', async () => {
    const send = jest.fn();
    function Form() {
      const [saving, setSaving] = useState(false);
      return (
        <Button
          label="Save"
          loading={saving}
          onPress={() => {
            setSaving(true);
            send();
          }}
        />
      );
    }
    await render(<Form />);
    await press(screen.getByRole('button', { name: 'Save' }));
    await press(screen.getByRole('button', { name: 'Save' }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('says whether what it controls is showing, and offers a ghost variant', async () => {
    const onPress = jest.fn();
    const ref = createRef<ComponentRef<typeof View>>();
    await render(<Button ref={ref} label="More" variant="ghost" expanded onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'More' });
    expect(button).toBeExpanded();
    expect(ref.current).not.toBeNull();
    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('leaves an inactive icon button without effect', async () => {
    const onPress = jest.fn();
    await render(<IconButton icon="chevron-back" label="Previous" inactive onPress={onPress} />);
    const button = screen.getByRole('button', { name: 'Previous' });
    expect(button).toBeDisabled();
    expect(button).not.toBeBusy();
    expect(takesPresses(button)).toBe(true);
    await press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('arrow keys in tab lists and radio groups', () => {
  const VALUES = ['one', 'two', 'three'] as const;
  type Value = (typeof VALUES)[number];

  /** The group's items with stand-in elements that record which one took the focus. */
  async function group(kind: 'tab' | 'radio', selected: Value = 'one') {
    Platform.OS = 'web';
    const onSelect = jest.fn();
    const focused: Value[] = [];
    let items!: ReturnType<typeof useRovingFocus<Value>>;
    function Probe() {
      items = useRovingFocus<Value>({ values: VALUES, selected, onSelect, kind });
      return null;
    }
    await render(<Probe />);
    for (const value of VALUES) items(value).ref!({ focus: () => focused.push(value) });
    const key = (from: Value, name: string) => {
      const preventDefault = jest.fn();
      items(from).onKeyDown!({ nativeEvent: { key: name }, preventDefault } as never);
      return preventDefault;
    };
    return { items, key, focused, onSelect };
  }

  it('is a single tab stop: the selected item', async () => {
    const { items } = await group('radio', 'two');
    expect(VALUES.map((value) => items(value).tabIndex)).toEqual([-1, 0, -1]);
  });

  it('moves between tabs without choosing, wrapping at the ends', async () => {
    const { key, focused, onSelect } = await group('tab');
    key('one', 'ArrowRight');
    key('one', 'ArrowLeft');
    key('two', 'Home');
    key('two', 'End');
    expect(focused).toEqual(['two', 'three', 'one', 'three']);
    expect(onSelect).not.toHaveBeenCalled();

    expect(key('two', ' ')).toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledWith('two');
  });

  it('chooses as it moves in a radio group, in both directions', async () => {
    const { key, focused, onSelect } = await group('radio');
    key('one', 'ArrowDown');
    key('one', 'ArrowUp');
    expect(focused).toEqual(['two', 'three']);
    expect(onSelect.mock.calls).toEqual([
      ['two', 'arrow'],
      ['three', 'arrow'],
    ]);
  });

  it('leaves other keys alone, and up and down in a tab list', async () => {
    const { key, focused } = await group('tab');
    for (const name of ['Tab', 'Enter', 'a', 'ArrowDown', 'ArrowUp']) {
      expect(key('one', name)).not.toHaveBeenCalled();
    }
    expect(focused).toEqual([]);
  });

  it.each(['altKey', 'ctrlKey', 'metaKey'])(
    'leaves a shortcut with %s to the browser',
    async (modifier) => {
      const { items, focused, onSelect } = await group('radio', 'two');
      const preventDefault = jest.fn();
      items('two').onKeyDown!({
        nativeEvent: { key: 'ArrowLeft', [modifier]: true },
        preventDefault,
      } as never);
      expect(preventDefault).not.toHaveBeenCalled();
      expect(focused).toEqual([]);
      expect(onSelect).not.toHaveBeenCalled();
    },
  );

  it('does nothing in a disabled group, which keeps its items out of the tab order', async () => {
    Platform.OS = 'web';
    const onSelect = jest.fn();
    let items!: ReturnType<typeof useRovingFocus<string>>;
    function Probe() {
      items = useRovingFocus({
        values: ['a', 'b'],
        selected: 'a',
        onSelect,
        kind: 'radio',
        disabled: true,
      });
      return null;
    }
    await render(<Probe />);
    items('b').onKeyDown!({ nativeEvent: { key: ' ' }, preventDefault: () => {} } as never);
    expect(items('a').tabIndex).toBeUndefined();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('adds nothing on native', async () => {
    let items!: ReturnType<typeof useRovingFocus<string>>;
    function Probe() {
      items = useRovingFocus({ values: ['a'], selected: 'a', onSelect: () => {}, kind: 'tab' });
      return null;
    }
    await render(<Probe />);
    expect(items('a')).toEqual({});
  });
});

describe('ChipGroup', () => {
  const options = [
    { value: 'a', label: 'First', id: 'tab-a', panelId: 'panel-a' },
    { value: 'b', label: 'Second', id: 'tab-b' },
  ];

  it('points a tab at its panel only when that panel exists', async () => {
    await render(
      <ChipGroup label="Parts" kind="tabs" options={options} value="a" onChange={() => {}} />,
    );
    const first = screen.getByRole('tab', { name: 'First', selected: true });
    expect(first.props).toMatchObject({ id: 'tab-a', 'aria-controls': 'panel-a' });
    expect(
      screen.getByRole('tab', { name: 'Second', selected: false }).props['aria-controls'],
    ).toBeUndefined();
  });

  it('draws a segmented filter as a radio group', async () => {
    const onChange = jest.fn();
    await render(
      <ChipGroup label="Show" kind="segmented" options={options} value="a" onChange={onChange} />,
    );
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByRole('radio', { name: 'First', checked: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'First' }));
    expect(onChange).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('radio', { name: 'Second', checked: false }));
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('draws a dense segmented switch with the same radios, a 44 px target around a 32 px shape', async () => {
    const onChange = jest.fn();
    await render(
      <ChipGroup
        label="Show"
        kind="segmented"
        dense
        options={options}
        value="a"
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('radio', { name: 'First', checked: true })).toBeTruthy();
    const target = StyleSheet.flatten(screen.getByRole('radio', { name: 'Second' }).props.style);
    expect(target.minHeight).toBe(44);
    expect(target.minWidth).toBe(44);
    await fireEvent.press(screen.getByRole('radio', { name: 'Second', checked: false }));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

describe('page titles', () => {
  it.each([
    ['/', undefined, 'My Trips | TripSync'],
    ['/trips/42/cover', undefined, 'Trip cover | TripSync'],
    ['/profile', undefined, 'Profile | TripSync'],
    ['/login', undefined, 'Sign in | TripSync'],
    ['/trips/new', undefined, 'New trip | TripSync'],
    ['/trips/42', undefined, 'Trip | TripSync'],
    ['/trips/42', 'itinerary', 'Itinerary | TripSync'],
    ['/trips/42', 'members', 'Members | TripSync'],
    ['/trips/42', 'bookings', 'Bookings | TripSync'],
    ['/trips/42', 'expenses', 'Expenses | TripSync'],
    ['/trips/42', 'checklists', 'Checklists | TripSync'],
    ['/trips/42', 'overview', 'Trip | TripSync'],
    ['/trips/42', 'nonsense', 'Trip | TripSync'],
    ['/trips/42', 'toString', 'Trip | TripSync'],
    ['/trips/42/edit', undefined, 'Edit trip | TripSync'],
    ['/trips/42/invite', 'members', 'Invite | TripSync'],
    ['/trips/42/activities/new', undefined, 'Add activity | TripSync'],
    ['/trips/42/activities/7', undefined, 'Edit activity | TripSync'],
    ['/invitations/9', undefined, 'Invitation | TripSync'],
    ['/nowhere', undefined, 'TripSync'],
  ])('names %s (%s)', (path, section, title) => {
    expect(pageTitle(path, section)).toBe(title);
  });
});

describe('skip to main content', () => {
  it('is a button on the web, so that Enter and Space press it, and nothing on native', async () => {
    const native = await render(<SkipLink />);
    expect(screen.queryByText('Skip to main content')).toBeNull();
    await native.unmount();

    Platform.OS = 'web';
    await render(<SkipLink />);
    // react-native-web does not press a link without an address from the keyboard.
    expect(screen.getByRole('button', { name: 'Skip to main content' })).toBeTruthy();
  });

  const element = (onScreen: boolean, hidden = false) => ({
    getClientRects: () => ({ length: onScreen ? 1 : 0 }),
    closest: () => (hidden ? {} : null),
    setAttribute: jest.fn(),
    focus: jest.fn(),
  });

  it('focuses the main content that is on screen, not one behind it', () => {
    const [off, behind, shown] = [element(false), element(true, true), element(true)];
    focusMain({ querySelectorAll: () => [off, behind, shown] } as unknown as Document);
    expect(shown.setAttribute).toHaveBeenCalledWith('tabindex', '-1');
    expect(shown.focus).toHaveBeenCalled();
    expect(off.focus).not.toHaveBeenCalled();
    expect(behind.focus).not.toHaveBeenCalled();
  });
});
