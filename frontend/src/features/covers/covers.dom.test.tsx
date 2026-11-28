/** Covers in a DOM: radio semantics and the keyboard, and links that are never inside a control. */
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

import { searchCovers } from '@/api/covers';
import { createQueryClient } from '@/api/queryClient';
import { click, focus, mount, press, unmount } from '@/test/dom';

import { CoverCredit, CoverImage } from './CoverPhoto';
import { CoverScreen } from './CoverScreen';
import { coverFixture as cover } from './testFixtures';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('@/api/covers', () => ({
  searchCovers: jest.fn(),
  selectCover: jest.fn(),
  removeCover: jest.fn(),
}));
jest.mock('expo-router', () => ({
  router: { canGoBack: () => false, replace: jest.fn(), navigate: jest.fn() },
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: 't1' }),
}));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'u1' } }),
}));
jest.mock('@/features/trips/useDiscardGuard', () => ({
  useDiscardGuard: () => ({
    setSaving: () => {},
    requestClose: (close: () => void) => close(),
    bypassGuard: () => {},
    navigation: { isFocused: () => true, canGoBack: () => false },
  }),
}));
jest.mock('@/components/tabBarLock', () => ({ useLockTabBar: () => {} }));
jest.mock('@/components/feedback', () => ({
  useAlert: () => ({ confirm: async () => false }),
  useToast: () => ({ success: () => {} }),
}));
jest.mock('@/components/feedback/ToastViewport', () => ({ ToastViewport: () => null }));
jest.mock('@/features/trips/useTrip', () => {
  const trip = {
    id: 't1',
    destinationCity: 'Lisbon',
    destinationCountry: 'PT',
    ownerId: 'u1',
    role: 'OWNER',
    cover: null,
  };
  return { useTrip: () => ({ trip, unavailable: false }) };
});

afterEach(unmount);

const radios = () => [...document.querySelectorAll<HTMLElement>('[role="radio"]')];
const checked = () => radios().map((r) => r.getAttribute('aria-checked'));
const control = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('button, [role="button"]')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent) === name,
  )!;

async function openWithResults() {
  (searchCovers as jest.Mock).mockResolvedValue({
    items: [cover('a'), cover('b')],
    page: 1,
    totalPages: 1,
  });
  const client = createQueryClient({ retryDelay: 0 });
  await mount(
    <QueryClientProvider client={client}>
      <CoverScreen />
    </QueryClientProvider>,
  );
  await click(control('Search'));
  await act(async () => {});
}

it('is one radio group: arrows move and choose, and the choice is announced', async () => {
  await openWithResults();

  expect(document.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Photos');
  expect(checked()).toEqual(['false', 'false']);
  expect(radios().map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1']);

  await focus(radios()[0]);
  await press(radios()[0], ' ');
  expect(checked()).toEqual(['true', 'false']);
  await press(radios()[0], 'ArrowRight');
  expect(checked()).toEqual(['false', 'true']);
  expect(document.activeElement).toBe(radios()[1]);

  const status = [...document.querySelectorAll('[role="status"]')].map((n) => n.textContent);
  expect(status).toContain('Selected photo by Author b.');
});

it('puts no link inside a selectable photo, and every credit is a safe new-tab link', async () => {
  await openWithResults();

  for (const radio of radios()) expect(radio.querySelector('a')).toBeNull();
  const links = [...document.querySelectorAll('a')];
  expect(links.map((a) => a.textContent)).toEqual(['Author a', 'Unsplash', 'Author b', 'Unsplash']);
  for (const link of links) {
    expect(link.closest('[role="radio"], button')).toBeNull();
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('href')).toContain('utm_source=tripsync&utm_medium=referral');
  }

  await click(links[0] as HTMLElement);
  expect(checked()).toEqual(['false', 'false']);
});

it('names a described photograph on the web, and hides a decorative one', async () => {
  await mount(<CoverImage uri="data:," alt="A view of the river" onError={() => {}} />);
  expect(document.querySelector('[aria-label="A view of the river"]')).not.toBeNull();

  await mount(<CoverImage uri="data:," onError={() => {}} />);
  expect(document.querySelector('[aria-hidden="true"]')).not.toBeNull();
  expect(document.querySelector('[aria-label]')).toBeNull();
});

it('credits by name and by the provider, as links', async () => {
  await mount(<CoverCredit cover={cover('a', 'Ana Silva')} />);

  expect(document.body.textContent).toBe('Photo byAna SilvaonUnsplash');
  expect([...document.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
    cover('a').photographerUrl,
    cover('a').providerUrl,
  ]);
});
