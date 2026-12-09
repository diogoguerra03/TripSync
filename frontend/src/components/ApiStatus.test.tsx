import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';

import type { ApiHealthStatus } from '@/api/useApiHealth';

import { ApiStatus } from './ApiStatus';

let mockStatus: ApiHealthStatus = 'checking';
const mockRecheck = jest.fn();
jest.mock('@/api/useApiHealth', () => ({
  useApiHealth: () => ({ status: mockStatus, recheck: mockRecheck }),
}));

const devFlag = (globalThis as { __DEV__?: boolean }).__DEV__;
afterEach(async () => {
  await cleanup();
  (globalThis as { __DEV__?: boolean }).__DEV__ = devFlag;
  mockStatus = 'checking';
  mockRecheck.mockClear();
  jest.useRealTimers();
});

function production() {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
}

describe('ApiStatus in a production build', () => {
  it.each(['checking', 'online'] as const)('shows nothing while %s', async (status) => {
    production();
    mockStatus = status;
    await render(<ApiStatus />);
    expect(screen.queryByText(/API/)).toBeNull();
    expect(screen.queryByText(/cannot be reached/)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps one polite live region mounted, so a change is announced', async () => {
    production();
    mockStatus = 'online';
    await render(<ApiStatus />);
    expect(screen.container.queryAll((node) => node.props.role === 'status')).toHaveLength(1);
  });

  it('says so when the API cannot be reached, and offers to check again', async () => {
    production();
    mockStatus = 'offline';
    await render(<ApiStatus />);
    expect(screen.getByText(/TripSync cannot be reached/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockRecheck).toHaveBeenCalledTimes(1);
  });

  it('keeps the notice, as "checking", while the new check runs, then confirms the recovery', async () => {
    production();
    jest.useFakeTimers();
    mockStatus = 'offline';
    const view = await render(<ApiStatus />);

    mockStatus = 'checking';
    await view.rerender(<ApiStatus />);
    expect(screen.getByText('Checking the connection…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

    mockStatus = 'online';
    await view.rerender(<ApiStatus />);
    expect(screen.getByText('Connection restored')).toBeTruthy();
    expect(screen.queryByText(/cannot be reached/)).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(4_100);
    });
    expect(screen.queryByText('Connection restored')).toBeNull();
  });
});

describe('ApiStatus in development', () => {
  it('shows the raw status as a diagnostic where the shell asks for it', async () => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = true;
    mockStatus = 'online';
    await render(<ApiStatus diagnostic />);
    expect(screen.getByText('API: online')).toBeTruthy();
  });

  it('keeps it out of the way where there is no room for it (a phone)', async () => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = true;
    mockStatus = 'online';
    await render(<ApiStatus />);
    expect(screen.queryByText(/API/)).toBeNull();
  });
});
