import { useState } from 'react';

import type { BookingDto } from '@/api/bookings';
import { click, focus, focused, mount, named, unmount } from '@/test/dom';

import { BookingFilters } from './BookingFilters';
import type { CategoryFilter, StatusFilter } from './logic';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

afterEach(unmount);

const booking = (id: string, category: BookingDto['category']) =>
  ({ id, category, status: 'BOOKED' }) as BookingDto;

function Filters() {
  const [category, setCategory] = useState<CategoryFilter>('FLIGHT');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  return (
    <BookingFilters
      bookings={[booking('a', 'FLIGHT'), booking('b', 'TRAIN')]}
      category={category}
      status={status}
      onCategory={setCategory}
      onStatus={setStatus}
    />
  );
}

it('hands the focus to the first filter when Clear goes after clearing', async () => {
  await mount(<Filters />);
  await focus(named('Clear filters'));
  await click(named('Clear filters'));
  expect(document.querySelector('[aria-label="Clear filters"]')).toBeNull();
  expect(focused()).toBe('Category: all categories');
});

it('says which filter is open, and what each button chooses', async () => {
  await mount(<Filters />);
  const category = named('Category: Flight');
  expect(category.getAttribute('aria-expanded')).toBe('false');
  expect(category.getAttribute('aria-haspopup')).toBe('menu');
  await click(category);
  expect(named('Category: Flight').getAttribute('aria-expanded')).toBe('true');
  expect(named('Flight, 1 booking').getAttribute('aria-checked')).toBe('true');
});
