import { render, screen } from '@testing-library/react-native';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { AuthHeroHeader, AuthHeroPanel } from './AuthHero';

describe('AuthHero', () => {
  it('hides the decorative photo from assistive tech but keeps the brand readable', async () => {
    await render(<AuthHeroHeader height={260} topInset={0} showTagline />);
    expect(screen.queryByTestId('auth-photo')).toBeNull();
    const photo = screen.getByTestId('auth-photo', { includeHiddenElements: true });
    expect(photo.props['aria-hidden']).toBe(true);
    expect(photo.props.importantForAccessibility).toBe('no');
    expect(screen.getByText('TripSync')).toBeTruthy();
  });

  it('hides the panel photo too and shows supporting copy only when tall enough', async () => {
    const tall = await render(<AuthHeroPanel height={900} />);
    expect(screen.queryByTestId('auth-photo')).toBeNull();
    expect(screen.getByText(/Shared itineraries/)).toBeTruthy();
    await tall.unmount();
    await render(<AuthHeroPanel height={400} />);
    expect(screen.queryByText(/Shared itineraries/)).toBeNull();
    expect(screen.getByText(/Plan together/)).toBeTruthy();
  });

  it('uses style.pointerEvents on the scrim instead of the deprecated prop', async () => {
    await render(<AuthHeroHeader height={260} topInset={0} showTagline />);
    const photo = screen.getByTestId('auth-photo', { includeHiddenElements: true });
    const scrim = photo.parent?.children[1] as unknown as {
      props: { pointerEvents?: string; style: StyleProp<ViewStyle> };
    };
    expect(scrim.props.pointerEvents).toBeUndefined();
    expect(StyleSheet.flatten(scrim.props.style)?.pointerEvents).toBe('none');
  });
});
