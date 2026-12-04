/** What only the web has: the browser's own fetch, tab visibility and the announced notices. */
import { act } from 'react';
import { Text } from 'react-native';

import { click, mount, named, unmount } from '@/test/dom';

import { LiveContext, type Live } from './liveContext';
import { LiveNotice, PAUSED_MESSAGE, RECONNECTING_MESSAGE } from './LiveNotice';
import { streamFetch } from './streamFetch';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

const { useAppVisible } = jest.requireActual<typeof import('./useAppVisible')>('./useAppVisible');

afterEach(unmount);

const setVisibility = (state: string) =>
  act(async () => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

it('uses the browser fetch for the stream', async () => {
  const original = globalThis.fetch;
  const fetchMock = jest.fn(async () => 'response');
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  await expect(streamFetch('/x', { method: 'GET' })).resolves.toBe('response');
  expect(fetchMock).toHaveBeenCalledWith('/x', { method: 'GET' });
  globalThis.fetch = original;
});

it('follows the visibility of the tab, and removes its listener', async () => {
  const add = jest.spyOn(document, 'addEventListener');
  const remove = jest.spyOn(document, 'removeEventListener');
  const seen: boolean[] = [];
  function Probe() {
    const visible = useAppVisible();
    seen.push(visible);
    return <Text>{String(visible)}</Text>;
  }
  await mount(<Probe />);
  expect(seen.at(-1)).toBe(true);
  await setVisibility('hidden');
  expect(seen.at(-1)).toBe(false);
  await setVisibility('visible');
  expect(seen.at(-1)).toBe(true);
  await unmount();
  const listener = add.mock.calls.find(([type]) => type === 'visibilitychange')?.[1];
  expect(listener).toBeDefined();
  expect(remove).toHaveBeenCalledWith('visibilitychange', listener);
  jest.restoreAllMocks();
});

describe('LiveNotice', () => {
  const notice = (live: Live) => (
    <LiveContext.Provider value={live}>
      <LiveNotice />
    </LiveContext.Provider>
  );
  const text = () => document.body.textContent ?? '';

  it('shows nothing while healthy, then each state, with Refresh while paused', async () => {
    const refresh = jest.fn();
    const view = await mount(notice({ status: 'ok', refresh }));
    expect(text()).toBe('');
    await view.rerender(notice({ status: 'reconnecting', refresh }));
    expect(text()).toContain(RECONNECTING_MESSAGE);
    expect(document.querySelector('button')).toBeNull();
    await view.rerender(notice({ status: 'paused', refresh }));
    expect(text()).toContain(PAUSED_MESSAGE);
    expect(text()).not.toContain(RECONNECTING_MESSAGE);
    await click(named('Refresh'));
    expect(refresh).toHaveBeenCalledTimes(1);
    await view.rerender(notice({ status: 'ok', refresh }));
    expect(text()).toBe('');
  });
});
