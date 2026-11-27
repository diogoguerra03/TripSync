import { QueryClientProvider, onlineManager, focusManager } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { act } from 'react';

import { ApiError } from '@/api/client';
import { searchPlaces, type PlaceSearchResult } from '@/api/places';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';

import { PlaceSearchField } from './PlaceSearchField';

jest.mock('@/api/places', () => ({ searchPlaces: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));

const searchMock = searchPlaces as jest.Mock;
const place = {
  latitude: 1,
  longitude: 2,
  source: 'GEOAPIFY' as const,
  placeId: 'p1',
  attribution: 'A source',
};
const results = (...names: string[]): PlaceSearchResult => ({
  items: names.map((name) => ({
    name,
    address: `${name} street`,
    category: 'tourism.sights',
    resultType: 'amenity',
    city: 'Lisbon',
    country: 'Portugal',
    place,
  })),
  attribution: [{ text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' }],
});
const failed = (status: number, code: string, retryAfterSeconds?: number) =>
  new ApiError('http', status, 'x', { code, retryAfterSeconds });

let client = createQueryClient({ retryDelay: 0 });
const onSelect = jest.fn();
const onTripLost = jest.fn();
type Props = { userId?: string; tripId?: string; active?: boolean };
const field = ({ userId = 'user-1', tripId = 't1', active = true }: Props = {}) => (
  <QueryClientProvider client={client}>
    <PlaceSearchField
      userId={userId}
      tripId={tripId}
      active={active}
      editable
      onSelect={onSelect}
      onTripLost={onTripLost}
    />
  </QueryClientProvider>
);

beforeEach(() => {
  jest.useFakeTimers();
  searchMock.mockReset();
  searchMock.mockResolvedValue(results('Tower'));
  onSelect.mockReset();
  onTripLost.mockReset();
  client = createQueryClient({ retryDelay: 0 });
});
afterEach(async () => {
  await cleanup();
  clearQueryClient(client);
  jest.useRealTimers();
});

/** Lets time pass, then lets what that started (a render, a request, its answer) arrive. */
const wait = async (ms = 400) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
};
const type = (text: string) =>
  fireEvent.changeText(screen.getByLabelText('Search for a place'), text);
const search = async (text: string) => {
  await type(text);
  await wait();
};
const row = (name: string) => screen.queryByRole('button', { name: new RegExp(`^${name},`) });
const sent = () => searchMock.mock.calls.map((call) => call[1].query);

it('asks nothing when idle or below three characters, and says so', async () => {
  await render(field());
  await wait();
  await search('ab');
  expect(screen.getByText('Type at least 3 characters.')).toBeTruthy();
  await search('  a   ');
  expect(searchMock).not.toHaveBeenCalled();
});

it('limits what can be typed to 100 characters', async () => {
  await render(field());
  expect(screen.getByLabelText('Search for a place').props.maxLength).toBe(100);
  await search('x'.repeat(101));
  expect(searchMock).not.toHaveBeenCalled();
});

it('waits for typing to pause and sends the normalised text once', async () => {
  await render(field());
  await type('Tow');
  await wait(200);
  await type('Towe');
  await wait(200);
  await type('  Tower   bridge ');
  await wait(349);
  expect(searchMock).not.toHaveBeenCalled();
  await wait(1);
  expect(sent()).toEqual(['Tower bridge']);
  await search('Tower bridge'); // the same normalised text
  expect(searchMock).toHaveBeenCalledTimes(1);
  expect(searchMock.mock.calls[0].slice(0, 2)).toEqual([
    't1',
    { query: 'Tower bridge', language: 'en' },
  ]);
  expect(searchMock.mock.calls[0][3]).toBe('user-1');
});

it('shows results with what tells them apart and their attribution', async () => {
  await render(field());
  await search('Tower');
  expect(screen.getByText('1 place found.')).toBeTruthy();
  expect(row('Tower')!.props.accessibilityLabel).toBe(
    'Tower, Tower street, Sight · Lisbon, Portugal',
  );
  expect(screen.getByRole('link', { name: 'Powered by Geoapify' })).toBeTruthy();
});

it('aborts a superseded search and never lets its late answer through', async () => {
  let answerOld!: (value: PlaceSearchResult) => void;
  searchMock.mockImplementationOnce(
    () => new Promise<PlaceSearchResult>((resolve) => (answerOld = resolve)),
  );
  searchMock.mockResolvedValueOnce(results('New'));
  await render(field());
  await search('older');
  const oldSignal: AbortSignal = searchMock.mock.calls[0][2];
  expect(screen.getByText('Searching…')).toBeTruthy();
  await search('newer');
  expect(oldSignal.aborted).toBe(true);
  await act(async () => answerOld(results('Old')));
  expect(row('New')).toBeTruthy();
  expect(row('Old')).toBeNull();
});

it('aborts the search when the field goes away', async () => {
  searchMock.mockImplementation(() => new Promise(() => {}));
  const view = await render(field());
  await search('Tower');
  await view.unmount();
  expect(searchMock.mock.calls[0][2].aborted).toBe(true);
});

it('selects only on a press, closes, and does not search again', async () => {
  await render(field());
  await search('Tower');
  expect(onSelect).not.toHaveBeenCalled();
  await fireEvent.press(row('Tower')!);
  expect(onSelect).toHaveBeenCalledWith(results('Tower').items[0]);
  expect(screen.getByLabelText('Search for a place').props.value).toBe('');
  await wait(1000);
  expect(row('Tower')).toBeNull();
  expect(searchMock).toHaveBeenCalledTimes(1);
});

it('clears the search', async () => {
  await render(field());
  await search('Tower');
  await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
  expect(row('Tower')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
});

it('says when nothing is found', async () => {
  searchMock.mockResolvedValue(results());
  await render(field());
  await search('zzzzz');
  expect(
    screen.getByText('No places found. You can still type the location yourself.'),
  ).toBeTruthy();
});

it('keeps a failure as it is: no retry, no refetch on focus, reconnect or reactivation', async () => {
  searchMock.mockRejectedValue(failed(503, 'place_search_unavailable'));
  const view = await render(field());
  await search('Tower');
  expect(screen.getByText(/Place search is unavailable/)).toBeTruthy();
  await view.rerender(field({ active: false }));
  await view.rerender(field());
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
  });
  await wait(60_000);
  expect(searchMock).toHaveBeenCalledTimes(1);
  focusManager.setFocused(undefined);

  searchMock.mockResolvedValue(results('Tower'));
  await fireEvent.press(screen.getByRole('button', { name: 'Search again' }));
  await wait();
  expect(searchMock).toHaveBeenCalledTimes(2);
  expect(row('Tower')).toBeTruthy();
});

it('offline: explains and offers to search again', async () => {
  searchMock.mockRejectedValue(new ApiError('network', 0, 'x'));
  await render(field());
  await search('Tower');
  expect(screen.getByText(/Check your connection/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Search again' })).toBeTruthy();
});

it.each([
  [429, 'place_search_throttled'],
  [503, 'place_search_busy'],
])('after a %s %s sends nothing until Retry-After has passed', async (status, code) => {
  searchMock.mockRejectedValueOnce(failed(status, code, 20));
  await render(field());
  await search('Tower');
  expect(screen.queryByRole('button', { name: 'Search again' })).toBeNull();
  await search('Tower bridge');
  expect(searchMock).toHaveBeenCalledTimes(1);
  // Typed while paused: still says why, and what was refused.
  expect(screen.getByText(/searched a lot just now|Place search is busy/)).toBeTruthy();
  await search('Tower');
  await wait(20_000);
  // The pause is over: still nothing by itself for the refused text.
  expect(searchMock).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Search again' }));
  await wait();
  expect(searchMock).toHaveBeenCalledTimes(2);
});

it('when the daily quota is used up, offers no retry', async () => {
  searchMock.mockRejectedValue(failed(503, 'place_search_quota_exhausted', 40_000));
  await render(field());
  await search('Tower');
  expect(screen.getByText(/today's limit/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Search again' })).toBeNull();
  await search('Other place');
  expect(searchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/today's limit/)).toBeTruthy();
});

const MINUTE = 60_000;

it.each<[string, unknown]>([
  ['a result', results('Tower')],
  ['a failure', failed(503, 'place_search_unavailable')],
])('never asks again by itself for %s, however old it is', async (_what, outcome) => {
  if (outcome instanceof Error) searchMock.mockRejectedValue(outcome);
  else searchMock.mockResolvedValue(outcome);
  const view = await render(field());
  await search('Tower');
  await wait(6 * MINUTE);
  await view.rerender(field({ active: false }));
  await view.rerender(field());
  await wait();
  await act(async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
  await wait();
  expect(searchMock).toHaveBeenCalledTimes(1);
  focusManager.setFocused(undefined);
});

it('sends nothing by itself when a long pause ends', async () => {
  searchMock.mockRejectedValue(failed(503, 'place_search_quota_exhausted', 600));
  await render(field());
  await search('Tower');
  await wait(11 * MINUTE);
  expect(searchMock).toHaveBeenCalledTimes(1);
});

it('keeps a pause when the field is closed and opened again, per account', async () => {
  searchMock.mockRejectedValueOnce(failed(429, 'place_search_throttled', 60));
  const first = await render(field());
  await search('Tower');
  await first.unmount();

  const again = await render(field());
  await search('Other');
  expect(searchMock).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/searched a lot/)).toBeTruthy();
  await again.rerender(field({ userId: 'user-2', tripId: 't2' }));
  await again.unmount();
  await render(field({ userId: 'user-2' }));
  await search('Other');
  expect(searchMock).toHaveBeenCalledTimes(2);
});

it('offline it fails at once and nothing is sent later on its own', async () => {
  searchMock.mockRejectedValue(new ApiError('network', 0, 'x'));
  onlineManager.setOnline(false);
  try {
    await render(field());
    await search('Tower');
    expect(screen.getByText(/Check your connection/)).toBeTruthy();
    expect(screen.queryByText('Searching…')).toBeNull();
    await act(async () => onlineManager.setOnline(true));
    await wait(MINUTE);
    expect(searchMock).toHaveBeenCalledTimes(1);
  } finally {
    onlineManager.setOnline(true);
  }
});

it('never shows an earlier text’s answer under what is typed now', async () => {
  await render(field());
  await search('Tower');
  expect(row('Tower')).toBeTruthy();
  await type('Towers');
  expect(row('Tower')).toBeNull();
  expect(screen.getByText('Searching…')).toBeTruthy();
});

it('asks nothing while inactive', async () => {
  await render(field({ active: false }));
  await search('Tower');
  expect(searchMock).not.toHaveBeenCalled();
});

it('keeps results to the account and the trip they were asked for', async () => {
  const view = await render(field());
  await search('Tower');
  expect(client.getQueryData(['places', 'user-1', 't1', 'en', 'Tower'])).toBeTruthy();

  searchMock.mockImplementation(() => new Promise(() => {}));
  await view.rerender(field({ userId: 'user-2' }));
  await wait();
  expect(row('Tower')).toBeNull();
  await view.rerender(field({ tripId: 't2' }));
  await wait();
  expect(row('Tower')).toBeNull();
  expect(searchMock.mock.calls.map((c) => [c[0], c[3]])).toEqual([
    ['t1', 'user-1'],
    ['t1', 'user-2'],
    ['t2', 'user-1'],
  ]);
});

it('reports a trip that is no longer accessible, but not another kind of 404', async () => {
  searchMock.mockRejectedValueOnce(
    new ApiError('http', 404, 'x', { detail: 'No static resource.' }),
  );
  await render(field());
  await search('Tower');
  expect(onTripLost).not.toHaveBeenCalled();
  searchMock.mockRejectedValueOnce(new ApiError('http', 404, 'x', { detail: 'Trip not found.' }));
  await search('Tower bridge');
  expect(onTripLost).toHaveBeenCalled();
});
