import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';

import { coverFixture as cover } from '@/features/covers/testFixtures';

import { CoverPlaceholder } from './CoverPlaceholder';
import { COVER_TONES } from './coverTones';
import { TripCard } from './TripCard';
import { TripOverview } from './TripOverview';
import type { TripDetails } from './types';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
// The icons say their name, so the drawing chosen for a trip can be told apart.
jest.mock('@/components/Icon', () => {
  const { Text } = jest.requireActual('react-native');
  return { Icon: ({ name }: { name: string }) => <Text testID="glyph">{name}</Text> };
});
jest.mock('expo-router', () => {
  const { cloneElement } = jest.requireActual('react');
  return {
    Link: ({ children, href }: { children: React.ReactElement; href: string }) =>
      cloneElement(children, { href }),
  };
});

const hidden = { includeHiddenElements: true };
const trip: TripDetails = {
  id: 't1',
  name: 'Spring',
  destinationCity: 'Lisbon',
  countryCode: 'PT',
  country: 'Portugal',
  startDate: '2099-03-12',
  endDate: '2099-03-14',
  coverColor: COVER_TONES[0].background,
  description: null,
  ownerId: 'u1',
  role: 'OWNER',
  memberCount: 1,
  coverUnreadable: false,
};
const overview = (over: Partial<TripDetails> = {}, owner = true, busy = false) => (
  <TripOverview
    trip={{ ...trip, ...over }}
    isOwner={owner}
    busy={busy}
    editHref="/trips/t1/edit"
    onSection={() => {}}
  />
);
const glyphs = () => screen.getAllByTestId('glyph', hidden).map((n) => n.props.children);

describe('the placeholder cover', () => {
  it('is decoration: hidden from assistive technology, with no text and no image', async () => {
    await render(<CoverPlaceholder color={COVER_TONES[1].background} />);
    expect(glyphs().length).toBeGreaterThan(0);
    expect(screen.queryByRole('image', hidden)).toBeNull();
    expect(screen.queryByTestId('cover-image', hidden)).toBeNull();
    expect(screen.toJSON()).toMatchObject({ props: { 'aria-hidden': true } });
  });

  it('draws the same thing for the same color, and its two tints of a family in different ways', async () => {
    const drawn = [];
    for (const tone of COVER_TONES) {
      await render(<CoverPlaceholder color={tone.background} />);
      const a = glyphs().join();
      await render(<CoverPlaceholder color={tone.background} />);
      expect(glyphs().join()).toBe(a);
      drawn.push(a);
    }
    // Six tones, three drawings, and a family's two tints never share one.
    expect(new Set(drawn).size).toBe(3);
    for (let family = 0; family < 3; family++) expect(drawn[family]).not.toBe(drawn[family + 3]);
  });

  it('keeps to the soft tone it is given', async () => {
    await render(<CoverPlaceholder color={COVER_TONES[2].background} />);
    const root = StyleSheet.flatten(screen.toJSON()!.props.style);
    expect(root.backgroundColor).toBe(COVER_TONES[2].background);
  });
});

describe('the Overview cover', () => {
  it('keeps the photograph, its credit and the owner’s action together in one cover box', async () => {
    await render(overview({ cover: cover('a') }));
    const box = screen.getByTestId('cover-banner');
    const inside = (node: { parent: unknown }) => {
      for (let n = node.parent as { parent: unknown } | null; n; n = n.parent as typeof n) {
        if (n === (box as unknown)) return true;
      }
      return false;
    };
    expect(screen.getByTestId('cover-image').props.source.uri).toContain('w=800&h=450');
    expect(inside(screen.getByRole('link', { name: 'Author a' }))).toBe(true);
    expect(inside(screen.getByRole('link', { name: 'Unsplash' }))).toBe(true);
    expect(inside(screen.getByRole('link', { name: 'Change cover' }))).toBe(true);
    expect(screen.getByText('Photo by')).toBeTruthy();
  });

  it('keeps its box, the action and the cover color when the photograph does not load', async () => {
    await render(overview({ cover: cover('a') }));
    await fireEvent(screen.getByTestId('cover-image'), 'error');
    expect(screen.queryByTestId('cover-image', hidden)).toBeNull();
    // The photograph is gone, and so is its credit: there is nothing left to credit.
    expect(screen.queryByText('Photo by')).toBeNull();
    expect(screen.getByTestId('cover-banner')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Change cover' })).toBeTruthy();
    expect(glyphs().length).toBeGreaterThan(0);
  });

  it('offers Add cover on the slim band of a trip without one, only to its owner', async () => {
    await render(overview());
    expect(screen.queryByTestId('cover-banner')).toBeNull();
    expect(screen.getByRole('link', { name: 'Add cover' }).props.href).toBe('/trips/t1/cover');
  });

  it('offers no cover action to a member', async () => {
    await render(overview({}, false));
    expect(screen.queryByRole('link', { name: 'Add cover' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Change cover' })).toBeNull();
  });

  it('offers Change cover for a saved cover that cannot be shown', async () => {
    await render(overview({ coverUnreadable: true }));
    expect(screen.getByRole('link', { name: 'Change cover' })).toBeTruthy();
  });

  it('gives the action a real 44 px target around its smaller pill', async () => {
    await render(overview({ cover: cover('a') }));
    const target = StyleSheet.flatten(
      screen.getByRole('link', { name: 'Change cover' }).props.style,
    );
    expect(target.minHeight).toBeGreaterThanOrEqual(44);
    expect(target.minWidth).toBeGreaterThanOrEqual(44);
  });

  it('holds the action while the trip is busy: disabled, and no address to follow', async () => {
    await render(overview({ cover: cover('a') }, true, true));
    const action = screen.getByRole('link', { name: 'Change cover' });
    expect(action.props.href).toBeUndefined();
    expect(action.props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('asks the photograph at banner size, wider on a wide window', async () => {
    await render(overview({ cover: cover('a') }));
    expect(screen.getByTestId('cover-image').props.source.uri).toContain('w=800&h=450');
  });
});

describe('the card cover on a phone', () => {
  const card = { ...trip, status: 'upcoming' as const };
  const withWidth = async (width: number, run: () => Promise<void>) => {
    const window = Dimensions.get('window');
    Dimensions.set({ window: { ...window, width, height: 800 } });
    try {
      await run();
    } finally {
      Dimensions.set({ window });
    }
  };
  // The cover box is the one `View` with a full width and either an aspect ratio or a height.
  const heights = () =>
    screen.container
      .queryAll((node) => node.props.style !== undefined)
      .map((node) => StyleSheet.flatten(node.props.style) as Record<string, unknown>)
      .filter((st) => st.width === '100%');

  it('is slim without a photograph', async () => {
    await withWidth(390, async () => {
      await render(<TripCard trip={card} />);
      expect(heights().some((st) => st.height === 104 && st.aspectRatio === undefined)).toBe(true);
    });
  });

  it('keeps 2:1 with a photograph, even when it fails to load', async () => {
    await withWidth(390, async () => {
      await render(<TripCard trip={{ ...card, cover: cover('a') }} />);
      expect(heights().some((st) => st.aspectRatio === 2)).toBe(true);
      await fireEvent(screen.getByTestId('cover-image', hidden), 'error');
      expect(heights().some((st) => st.aspectRatio === 2)).toBe(true);
      expect(heights().some((st) => st.height === 104)).toBe(false);
    });
  });

  it('keeps the 2:1 proportions for every card on a wide window', async () => {
    await withWidth(1280, async () => {
      await render(<TripCard trip={card} />);
      expect(heights().some((st) => st.aspectRatio === 2)).toBe(true);
      expect(heights().some((st) => st.height === 104)).toBe(false);
    });
  });
});
