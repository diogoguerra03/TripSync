import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, StyleSheet } from 'react-native';

import { TripCard } from '@/features/trips/TripCard';
import type { TripWithStatus } from '@/features/trips/types';

import { photoColumns, defaultQuery } from './CoverScreen';
import { coverFixture as cover } from './testFixtures';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));
const mockOpened = jest.fn();
jest.mock('expo-router', () => {
  const { cloneElement } = jest.requireActual('react');
  return {
    // The link passes its press to its child, as the real one does with `asChild`.
    Link: ({ children, href }: { children: React.ReactElement; href: string }) =>
      cloneElement(children, { onPress: () => mockOpened(href) }),
    router: {},
    useIsFocused: () => true,
    useLocalSearchParams: () => ({}),
  };
});

const trip: TripWithStatus = {
  id: 't1',
  name: 'Spring',
  destinationCity: 'Lisbon',
  countryCode: 'PT',
  country: 'Portugal',
  startDate: '2099-03-12',
  endDate: '2099-03-14',
  coverColor: '#0E7C86',
  status: 'upcoming',
};

const hidden = { includeHiddenElements: true };
const image = () => screen.queryByTestId('cover-image', hidden);

beforeEach(() => mockOpened.mockReset());
afterEach(() => jest.restoreAllMocks());

describe('a trip card', () => {
  it('keeps its soft color and quiet route without a cover, with no initial and no credit', async () => {
    await render(<TripCard trip={trip} />);
    expect(image()).toBeNull();
    // No initial: a letter is not a picture of the place.
    expect(screen.queryByText('L', hidden)).toBeNull();
    expect(screen.queryByText('Photo by')).toBeNull();
  });

  it('shows the photograph at card size with its credit, and still opens the trip', async () => {
    await render(<TripCard trip={{ ...trip, cover: cover('a') }} />);

    expect(image()!.props.source.uri).toBe(
      'https://images.unsplash.com/photo-a?ixid=test-ixid&ixlib=rb-4.1.0&w=800&h=450&fit=crop&auto=format&q=75',
    );
    await fireEvent.press(screen.getByRole('link', { name: /^Spring\./ }));
    expect(mockOpened).toHaveBeenCalledWith('/trips/t1');
  });

  it('keeps the credit outside the card’s link: following it opens only the credit', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await render(<TripCard trip={{ ...trip, cover: cover('a') }} />);
    const card = screen.getByRole('link', { name: /^Spring\./ });
    const author = screen.getByRole('link', { name: 'Author a' });

    for (let node = author.parent; node; node = node.parent) expect(node).not.toBe(card);
    await fireEvent.press(author);
    await fireEvent.press(screen.getByRole('link', { name: 'Unsplash' }));

    expect(open.mock.calls.map((c) => c[0])).toEqual([
      cover('a').photographerUrl,
      cover('a').providerUrl,
    ]);
    expect(mockOpened).not.toHaveBeenCalled();
  });

  it('falls back when the image does not load, and tries a new address again', async () => {
    const view = await render(<TripCard trip={{ ...trip, cover: cover('a') }} />);
    await fireEvent(image()!, 'error');

    expect(image()).toBeNull();
    expect(screen.queryByRole('link', { name: 'Author a' })).toBeNull();

    await act(async () => view.rerender(<TripCard trip={{ ...trip, cover: cover('b') }} />));
    expect(image()!.props.source.uri).toContain('photo-b');
    expect(screen.getByRole('link', { name: 'Author b' })).toBeTruthy();
    // And back to the first: it gets a chance again.
    await act(async () => view.rerender(<TripCard trip={{ ...trip, cover: cover('a') }} />));
    expect(image()!.props.source.uri).toContain('photo-a');
  });

  it('keeps the image decorative: the card is already named by its summary', async () => {
    await render(<TripCard trip={{ ...trip, cover: cover('a') }} />);
    expect(image()!.props['aria-hidden']).toBe(true);
    expect(StyleSheet.flatten(image()!.props.style).position).toBe('absolute');
  });
});

describe('the dialog’s helpers', () => {
  it('searches the destination by city and country name, within the length', () => {
    expect(defaultQuery({ destinationCity: ' Kyoto ', destinationCountry: 'JP' })).toBe(
      'Kyoto Japan',
    );
    expect(
      defaultQuery({ destinationCity: 'a'.repeat(100), destinationCountry: 'PT' }),
    ).toHaveLength(100);
  });

  it('uses two columns on a phone and three where there is room', () => {
    expect([photoColumns(240), photoColumns(288), photoColumns(358), photoColumns(552)]).toEqual([
      1, 2, 2, 3,
    ]);
  });
});
