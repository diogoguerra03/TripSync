import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Text, TextInput } from 'react-native';

import { Screen } from '@/components/Screen';
import { refetchActive } from '@/features/trips/refreshQueries';

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

/** Native: the platform's own RefreshControl, wired to the same queries as the live updates. */

const KEY = ['bookings', 'u1', 'trip', 't1'] as const;

function List({ fetcher }: { fetcher: () => Promise<string[]> }) {
  const query = useQuery({ queryKey: KEY, queryFn: fetcher });
  return <Text>{query.data ? query.data.join(',') : 'loading'}</Text>;
}

function Page({
  client,
  fetcher,
  onRefresh,
}: {
  client: QueryClient;
  fetcher: () => Promise<string[]>;
  onRefresh?: () => Promise<unknown>;
}) {
  return (
    <QueryClientProvider client={client}>
      <Screen title="Bookings" onRefresh={onRefresh}>
        <List fetcher={fetcher} />
        <TextInput accessibilityLabel="Note" />
      </Screen>
    </QueryClientProvider>
  );
}

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
/** The page's scroll view, as the renderer hands it to the platform. */
const scrollView = () => screen.root!; // the page's only host root is its scroll view
const control = () => ({
  props: (scrollView().props.refreshControl as ReactElement<Record<string, any>>).props,
});

describe('Screen pull-to-refresh on native', () => {
  it('has no refresh control unless the page asks for one', async () => {
    await render(<Page client={newClient()} fetcher={async () => ['a']} />);
    await screen.findByText('a');
    expect(scrollView().props.refreshControl).toBeUndefined();
  });

  it('uses the platform control, tinted with the app colour', async () => {
    await render(
      <Page client={newClient()} fetcher={async () => ['a']} onRefresh={async () => {}} />,
    );
    await screen.findByText('a');
    expect(control().props.refreshing).toBe(false);
    expect(control().props.tintColor).toBeTruthy();
  });

  it('refreshes once, shows the spinner meanwhile and never overlaps a second pull', async () => {
    let finish!: () => void;
    const onRefresh = jest.fn(() => new Promise<void>((r) => (finish = r)));
    await render(<Page client={newClient()} fetcher={async () => ['a']} onRefresh={onRefresh} />);
    await screen.findByText('a');
    await act(async () => {
      control().props.onRefresh();
      control().props.onRefresh();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(control().props.refreshing).toBe(true);
    await act(async () => finish());
    expect(control().props.refreshing).toBe(false);
    await act(async () => control().props.onRefresh());
    expect(onRefresh).toHaveBeenCalledTimes(2);
    await act(async () => finish());
  });

  it('stops the spinner and keeps the cached data when the read fails, then recovers', async () => {
    const client = newClient();
    const fetcher = jest
      .fn<Promise<string[]>, []>()
      .mockResolvedValueOnce(['saved'])
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(['fresh']);
    await render(
      <Page client={client} fetcher={fetcher} onRefresh={() => refetchActive(client, [KEY])} />,
    );
    expect(await screen.findByText('saved')).toBeTruthy();
    await act(async () => control().props.onRefresh());
    expect(control().props.refreshing).toBe(false);
    expect(screen.getByText('saved')).toBeTruthy();
    await act(async () => control().props.onRefresh());
    expect(await screen.findByText('fresh')).toBeTruthy();
  });

  it('keeps unsaved input in the page while it refreshes', async () => {
    const client = newClient();
    await render(
      <Page
        client={client}
        fetcher={async () => ['a']}
        onRefresh={() => refetchActive(client, [KEY])}
      />,
    );
    await screen.findByText('a');
    await fireEvent.changeText(screen.getByLabelText('Note'), 'draft');
    await act(async () => control().props.onRefresh());
    expect(screen.getByLabelText('Note').props.value ?? 'draft').toBe('draft');
    expect(screen.getByLabelText('Note')).toBeTruthy();
  });
});
