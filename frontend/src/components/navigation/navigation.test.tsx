import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Animated, Text } from 'react-native';

import { tripNavLayout } from '@/features/trips/tripNavLayout';
import { duration, SCREEN_DISTANCE, SECTION_DISTANCE } from '@/theme';

import { BottomSheet } from './BottomSheet';
import { FloatingNav, type FloatingNavItem } from './FloatingNav';
import { tabTransition } from './tabTransition';
import { useGlide } from './useGlide';
import { useSectionEntrance } from './useSectionEntrance';

/**
 * The motion of the navigation (UX.5): the sliding indicators, the section entrance, the tab
 * transition and the More sheet, plus the rule that decides what fits in the trip's bar.
 */

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

function reduceMotion(enabled: boolean) {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(enabled);
}
/** One frame later: `useMotionReady` is true. */
const nextFrame = () =>
  act(async () => {
    jest.advanceTimersByTime(50);
  });

beforeEach(() => {
  jest.useFakeTimers();
  reduceMotion(false);
});
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** The `toValue` and `duration` of every `Animated.timing` started meanwhile. */
function spyTiming() {
  const real = Animated.timing;
  const calls: { toValue: unknown; duration?: number }[] = [];
  jest.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    calls.push({ toValue: config.toValue, duration: config.duration });
    return real(value, config);
  });
  return calls;
}

describe('useGlide (sliding indicators)', () => {
  type Props = { target: number | null; layout?: unknown };
  const read = (value: Animated.Value) =>
    (value as unknown as { __getValue(): number }).__getValue();

  it('places the first target at once, before and after the page is ready', async () => {
    const calls = spyTiming();
    const { result, rerender } = await renderHook(({ target }: Props) => useGlide(target), {
      initialProps: { target: null } as Props,
    });
    await rerender({ target: 120 });
    expect(read(result.current)).toBe(120);
    await nextFrame();
    expect(calls).toHaveLength(0);
  });

  it('glides to a later target over the navigation duration', async () => {
    const calls = spyTiming();
    const { rerender } = await renderHook(({ target }: Props) => useGlide(target), {
      initialProps: { target: 0 } as Props,
    });
    await nextFrame();
    await rerender({ target: 140 });
    expect(calls).toEqual([{ toValue: 140, duration: duration.navigation }]);
  });

  it('jumps instead of gliding when the layout changed (a resize)', async () => {
    const calls = spyTiming();
    const { result, rerender } = await renderHook(
      ({ target, layout }: Props) => useGlide(target, layout),
      { initialProps: { target: 0, layout: 70 } as Props },
    );
    await nextFrame();
    await rerender({ target: 160, layout: 80 });
    expect(calls).toHaveLength(0);
    expect(read(result.current)).toBe(160);
  });

  it('never glides with reduced motion', async () => {
    reduceMotion(true);
    const calls = spyTiming();
    const { result, rerender } = await renderHook(({ target }: Props) => useGlide(target), {
      initialProps: { target: 0 } as Props,
    });
    await nextFrame();
    await rerender({ target: 140 });
    expect(calls).toHaveLength(0);
    expect(read(result.current)).toBe(140);
  });
});

describe('useSectionEntrance', () => {
  const ORDER = ['a', 'b', 'c'] as const;
  type Section = (typeof ORDER)[number];
  const styleOf = (style: ReturnType<ReturnType<typeof useSectionEntrance<Section>>>) =>
    style && {
      opacity: (style.opacity as unknown as { __getValue(): number }).__getValue(),
      x: (style.transform[0].translateX as unknown as { __getValue(): number }).__getValue(),
    };

  it('does nothing for the section a page opens on', async () => {
    const { result } = await renderHook(() => useSectionEntrance<Section>('b', ORDER));
    await nextFrame();
    expect(result.current('b')).toBeNull();
  });

  it('fades a later section in from the right and an earlier one from the left, then lets go', async () => {
    const { result, rerender } = await renderHook(
      ({ value }: { value: Section }) => useSectionEntrance(value, ORDER),
      { initialProps: { value: 'b' as Section } },
    );
    await nextFrame();
    await rerender({ value: 'c' });
    // The first frame of the new section is already the start of its entrance.
    expect(styleOf(result.current('c'))).toEqual({ opacity: 0, x: SECTION_DISTANCE });
    expect(result.current('b')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(duration.navigation + 100);
    });
    expect(result.current('c')).toBeNull();

    await rerender({ value: 'a' });
    expect(styleOf(result.current('a'))).toEqual({ opacity: 0, x: -SECTION_DISTANCE });
  });

  it('starts the next entrance when a section is chosen mid-way', async () => {
    const { result, rerender } = await renderHook(
      ({ value }: { value: Section }) => useSectionEntrance(value, ORDER),
      { initialProps: { value: 'a' as Section } },
    );
    await nextFrame();
    await rerender({ value: 'b' });
    await act(async () => {
      jest.advanceTimersByTime(60);
    });
    await rerender({ value: 'c' });
    expect(result.current('b')).toBeNull();
    expect(styleOf(result.current('c'))).toEqual({ opacity: 0, x: SECTION_DISTANCE });
  });

  it('has no entrance before the page is ready or with reduced motion', async () => {
    const early = await renderHook(
      ({ value }: { value: Section }) => useSectionEntrance(value, ORDER),
      { initialProps: { value: 'a' as Section } },
    );
    await early.rerender({ value: 'b' }); // the first frame has not been drawn yet
    expect(early.result.current('b')).toBeNull();
    await cleanup();

    reduceMotion(true);
    const reduced = await renderHook(
      ({ value }: { value: Section }) => useSectionEntrance(value, ORDER),
      { initialProps: { value: 'a' as Section } },
    );
    await nextFrame();
    await reduced.rerender({ value: 'c' });
    expect(reduced.result.current('c')).toBeNull();
  });
});

describe('tabTransition (entering and leaving a trip)', () => {
  const sample = (enabled: boolean, progress: number) => {
    const options = tabTransition(enabled);
    const value = new Animated.Value(progress);
    const { sceneStyle } = options.sceneStyleInterpolator!({ current: { progress: value } });
    const style = sceneStyle as {
      opacity: Animated.AnimatedInterpolation<number>;
      transform: { translateX: Animated.AnimatedInterpolation<number> }[];
    };
    const read = (v: unknown) => (v as { __getValue(): number }).__getValue();
    return { opacity: read(style.opacity), x: read(style.transform[0].translateX) };
  };

  it('slides a screen further right in from the right, and fades the one left behind', () => {
    expect(sample(true, 1)).toEqual({ opacity: 0, x: SCREEN_DISTANCE });
    expect(sample(true, 0)).toEqual({ opacity: 1, x: 0 });
    expect(sample(true, -1)).toEqual({ opacity: 0, x: -SCREEN_DISTANCE });
  });

  it('keeps the same shape when off, with no duration (no remount of the screens)', () => {
    const on = tabTransition(true);
    const off = tabTransition(false);
    expect(Object.keys(off).sort()).toEqual(Object.keys(on).sort());
    expect(off).not.toHaveProperty('animation');
    expect(on.transitionSpec).toMatchObject({ config: { duration: duration.navigation } });
    expect(off.transitionSpec).toMatchObject({ config: { duration: 0 } });
  });
});

describe('tripNavLayout (what fits in the trip bar)', () => {
  it('keeps four sections and More at 320 px and wider with standard text', () => {
    for (const width of [320, 360, 390, 430]) {
      expect(tripNavLayout(width, 52)).toEqual({
        bar: ['overview', 'itinerary', 'bookings', 'expenses'],
        more: ['checklists', 'members'],
      });
    }
  });

  it('moves Expenses (then Bookings) into More rather than cutting labels', () => {
    // Larger text: the widest label is 64 px, and four items (three sections and More) fit.
    expect(tripNavLayout(320, 64)).toEqual({
      bar: ['overview', 'itinerary', 'bookings'],
      more: ['expenses', 'checklists', 'members'],
    });
    // A page zoomed to 200 % on a 390 px phone: 195 CSS px.
    expect(tripNavLayout(195, 52).bar).toEqual(['overview', 'itinerary']);
  });

  it('never keeps fewer than two sections, and assumes everything fits before measuring', () => {
    expect(tripNavLayout(120, 90).bar).toEqual(['overview', 'itinerary']);
    expect(tripNavLayout(0, 0).bar).toHaveLength(4);
    expect(tripNavLayout(390, 0).bar).toHaveLength(4);
  });
});

describe('FloatingNav', () => {
  const items = (overrides: Partial<FloatingNavItem>[] = []): FloatingNavItem[] =>
    [
      {
        key: 'a',
        label: 'Overview',
        icon: 'home-outline',
        onPress: jest.fn(),
        selected: true,
        current: true,
      },
      { key: 'b', label: 'Itinerary', icon: 'map-outline', onPress: jest.fn(), selected: false },
    ].map((item, i) => ({ ...item, ...overrides[i] }) as FloatingNavItem);

  it('is a named navigation landmark whose items always show their labels', async () => {
    await render(<FloatingNav label="Trip sections" items={items()} maxWidth={400} testID="nav" />);
    expect(screen.getByLabelText('Trip sections')).toBeTruthy();
    expect(screen.getByText('Overview')).toBeTruthy();
    expect(screen.getByText('Itinerary')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Overview' }).props['aria-current']).toBe('page');
    expect(screen.getByRole('button', { name: 'Itinerary' }).props['aria-current']).toBeUndefined();
  });

  it('draws one indicator, under the selected item, once the bar has been measured', async () => {
    await render(<FloatingNav label="Nav" items={items()} maxWidth={400} testID="nav" />);
    expect(screen.queryByTestId('nav-indicator', { includeHiddenElements: true })).toBeNull();
    const row = screen.getByTestId('nav-indicator-row');
    await fireEvent(row, 'layout', {
      nativeEvent: { layout: { width: 200, height: 52, x: 0, y: 0 } },
    });
    // Decoration only: hidden from assistive technology.
    const hidden = { includeHiddenElements: true };
    expect(screen.getAllByTestId('nav-indicator', hidden)).toHaveLength(1);
    expect(screen.queryByTestId('nav-indicator')).toBeNull();
  });

  it('presses an item, and none while locked', async () => {
    const list = items();
    const view = await render(<FloatingNav label="Nav" items={list} maxWidth={400} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Itinerary' }));
    expect(list[1].onPress).toHaveBeenCalledTimes(1);
    await view.rerender(<FloatingNav label="Nav" items={list} maxWidth={400} disabled />);
    const locked = screen.getByRole('button', { name: 'Itinerary' });
    expect(locked.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(locked);
    expect(list[1].onPress).toHaveBeenCalledTimes(1);
  });

  it('says an item opens a dialog, and whether it is open', async () => {
    await render(
      <FloatingNav
        label="Nav"
        items={items([{}, { label: 'More', expanded: false }])}
        maxWidth={400}
      />,
    );
    const more = screen.getByRole('button', { name: 'More' });
    expect(more.props['aria-haspopup']).toBe('dialog');
    expect(more.props.accessibilityState).toMatchObject({ expanded: false });
  });
});

describe('BottomSheet (More)', () => {
  const sheet = (open: boolean, onClose = jest.fn()) => (
    <BottomSheet open={open} onClose={onClose} title="More" testID="sheet">
      <Text>Checklists</Text>
    </BottomSheet>
  );

  it('is a modal dialog named by its heading, with a Close button and no drag handle', async () => {
    await render(sheet(true));
    const dialog = screen.getByTestId('sheet');
    expect(dialog.props.role).toBe('dialog');
    expect(dialog.props['aria-modal']).toBe(true);
    expect(screen.getByRole('header', { name: 'More' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(screen.queryByTestId('sheet-handle')).toBeNull();
  });

  it('closes with Close, the backdrop and Android Back', async () => {
    const onClose = jest.fn();
    await render(sheet(true, onClose));
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.press(screen.getByTestId('sheet-backdrop', { includeHiddenElements: true }));
    // Android Back: the Modal's request to close (the event goes up to it from inside).
    await fireEvent(screen.getByTestId('sheet-layer'), 'requestClose');
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('slides up over the sheet duration once measured, and down faster when closed', async () => {
    const calls = spyTiming();
    const view = await render(sheet(true));
    await nextFrame();
    await fireEvent(screen.getByTestId('sheet'), 'layout', {
      nativeEvent: { layout: { width: 390, height: 220, x: 0, y: 0 } },
    });
    expect(calls).toEqual(expect.arrayContaining([{ toValue: 0, duration: duration.sheet }]));
    calls.length = 0;
    await view.rerender(sheet(false));
    expect(calls).toEqual(expect.arrayContaining([{ toValue: 220, duration: duration.normal }]));
    // Still there while it leaves, but no longer a dialog anyone can reach.
    const hidden = { includeHiddenElements: true };
    expect(screen.getByTestId('sheet', hidden)).toBeTruthy();
    expect(screen.queryByTestId('sheet')).toBeNull();
    await act(async () => {
      jest.advanceTimersByTime(duration.normal + 100);
    });
    expect(screen.queryByTestId('sheet', hidden)).toBeNull();
  });

  it('opens and closes at once with reduced motion', async () => {
    reduceMotion(true);
    const calls = spyTiming();
    const view = await render(sheet(true));
    await act(async () => {});
    await fireEvent(screen.getByTestId('sheet'), 'layout', {
      nativeEvent: { layout: { width: 390, height: 220, x: 0, y: 0 } },
    });
    await view.rerender(sheet(false));
    expect(calls).toHaveLength(0);
    expect(screen.queryByTestId('sheet', { includeHiddenElements: true })).toBeNull();
  });
});
