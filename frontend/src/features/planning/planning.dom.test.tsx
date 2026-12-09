/** Insights in a DOM: the ARIA state, the keyboard and where the focus stays. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { InsightDto } from '@/api/insights';
import { click, focus, mount, press, unmount } from '@/test/dom';

import { InsightsPanel } from './InsightsPanel';
import type { InsightsResult } from './useInsights';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'user-1' } }),
}));

afterEach(unmount);

const budget = {
  code: 'BUDGET_EXCEEDED',
  severity: 'WARNING',
  date: null,
  dates: [],
  activityIds: [],
  bookingIds: [],
  details: { currency: 'EUR', budgetMinor: 100, spentMinor: 200, overByMinor: 100 },
} as InsightDto;

const result: InsightsResult = {
  data: { insights: [budget], total: 1, truncated: false },
  failed: false,
  refreshFailed: false,
  isFetching: false,
  refetch: () => {},
};

const panel = (over: Partial<InsightsResult> = {}) => (
  <QueryClientProvider client={new QueryClient()}>
    <InsightsPanel
      tripId="t1"
      result={{ ...result, ...over }}
      activities={[]}
      selected="2099-03-12"
      days={['2099-03-12']}
      shownOverlaps={new Set()}
      active
      onOpenActivity={() => {}}
      onSelectDay={() => {}}
    />
  </QueryClientProvider>
);

const header = () =>
  document.querySelector<HTMLElement>('[aria-label="Insights. Trip: 1 warning"]')!;

it('is one button that says whether it is open, from the keyboard too', async () => {
  await mount(panel());
  expect(header().tagName).toBe('BUTTON');
  expect(header().getAttribute('aria-expanded')).toBe('false');
  // Nothing of it is announced by itself.
  expect(document.querySelector('[aria-live], [role="alert"], [role="status"]')).toBeNull();

  await focus(header());
  await press(header(), 'Enter');
  expect(header().getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(header());
  const list = document.querySelector('[role="list"]')!;
  expect(list.getAttribute('aria-label')).toBe('Whole trip');
  expect(list.querySelectorAll('[role="listitem"]')).toHaveLength(1);
  expect(list.textContent).toContain('Warning · Spent €2.00 of €1.00.');
  expect(document.querySelector('[role="heading"], [role="alert"]')).toBeNull();

  await click(header());
  expect(header().getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('[role="list"]')).toBeNull();
});

it('keeps its row while checking, and says quietly when there is nothing relevant', async () => {
  await mount(panel({ data: undefined }));
  expect(document.body.textContent).toBe('Checking for insights…');
  expect(document.querySelector('[role="button"]')).toBeNull();
  await mount(panel({ data: { insights: [], total: 0, truncated: false } }));
  expect(document.body.textContent).toBe('No warnings or suggestions');
  expect(document.querySelector('[role="button"]')).toBeNull();
});
