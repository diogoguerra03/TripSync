import { cleanup, render, screen } from '@testing-library/react-native';
import { StyleSheet, type ViewStyle } from 'react-native';

import { MIN_TOUCH } from '@/theme';

import { Button } from './Button';
import { FloatingNav, FLOATING_NAV_FADE_HEIGHT } from './navigation/FloatingNav';

afterEach(cleanup);

const flat = (element: { props: Record<string, any> }) =>
  StyleSheet.flatten(element.props.style) as ViewStyle;

/**
 * Native layout assumptions a browser cannot check. Yoga (React Native) measures a content-sized
 * column with the room that is left as an upper bound, and a child with `flexGrow` takes all of
 * it: on a phone the Save changes button of Profile became a screen-high grey rectangle, while the
 * web's flexbox kept it 44 px. These pin the style properties that cause it, in every state.
 */
describe('a button never grows by itself in height (native layout)', () => {
  const states = [
    ['enabled', {}],
    ['disabled', { disabled: true }],
    ['inactive', { inactive: true }],
    ['loading', { loading: true }],
  ] as const;
  const variants = ['primary', 'secondary', 'ghost'] as const;

  for (const variant of variants) {
    for (const [state, props] of states) {
      it(`${variant}, ${state}: target and shape have no flexGrow, flex or fixed height`, async () => {
        await render(<Button label="Save changes" variant={variant} {...props} />);
        const target = screen.getByRole('button', { name: 'Save changes' });
        for (const style of [flat(target), flat(screen.getByText('Save changes').parent!)]) {
          expect(style.flexGrow ?? 0).toBe(0);
          expect(style.flex ?? 0).toBe(0);
          expect(style.height).toBeUndefined();
          expect(style.maxHeight).toBeUndefined();
        }
        expect(flat(target).minHeight).toBeGreaterThanOrEqual(MIN_TOUCH);
        expect(flat(screen.getByText('Save changes').parent!).minHeight).toBeGreaterThanOrEqual(
          MIN_TOUCH,
        );
      });
    }
  }

  it('a compact button is drawn lighter and also does not grow', async () => {
    await render(<Button label="Edit" size="compact" />);
    const style = flat(screen.getByText('Edit').parent!);
    expect(style.flexGrow ?? 0).toBe(0);
    expect(style.minHeight).toBe(32);
  });
});

describe('the floating navigation fade', () => {
  const items = [
    {
      key: 'a',
      label: 'My Trips',
      icon: 'airplane-outline' as const,
      selected: true,
      onPress() {},
    },
    { key: 'b', label: 'Profile', icon: 'person-outline' as const, selected: false, onPress() {} },
  ];

  it('is a 12–16 px strip at the bottom edge, never reaching above the bar', async () => {
    await render(<FloatingNav label="Main" items={items} maxWidth={252} />);
    const fade = flat(screen.getByTestId('floating-nav-fade', { includeHiddenElements: true }));
    expect(FLOATING_NAV_FADE_HEIGHT).toBeGreaterThanOrEqual(12);
    expect(FLOATING_NAV_FADE_HEIGHT).toBeLessThanOrEqual(16);
    expect(fade.height).toBe(FLOATING_NAV_FADE_HEIGHT);
    expect(fade.bottom).toBe(0);
    // Nothing is drawn upwards: no negative `top`, no full-column cover.
    expect(fade.top).toBeUndefined();
  });

  it('is not drawn while the bar is only reserved or hidden', async () => {
    await render(<FloatingNav label="Main" items={items} maxWidth={252} reserve />);
    expect(screen.queryByTestId('floating-nav-fade', { includeHiddenElements: true })).toBeNull();
    await cleanup();
    await render(<FloatingNav label="Main" items={items} maxWidth={252} hidden />);
    expect(screen.queryByTestId('floating-nav-fade', { includeHiddenElements: true })).toBeNull();
  });
});
