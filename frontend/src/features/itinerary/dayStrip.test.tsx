/** Phase 6.6: the horizontal day strip. The test renderer has no layout, so widths are told to it. */
import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { useState } from 'react';
import { ScrollView } from 'react-native';
// @ts-expect-error -- no types for this internal module; it is what the hook reads.
import * as windowSize from 'react-native/Libraries/Utilities/useWindowDimensions';

import { DayPicker, dayWidth, scrollTarget } from './DayPicker';
import { tripDays } from './grouping';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

const scrollTo = jest.fn();
const proto = (ScrollView as unknown as { prototype: { scrollTo: unknown } }).prototype;
const original = proto.scrollTo;

beforeAll(() => {
  proto.scrollTo = scrollTo;
});
afterAll(() => {
  proto.scrollTo = original;
});
beforeEach(() => scrollTo.mockClear());
afterEach(() => jest.restoreAllMocks());

const wide = () =>
  jest
    .spyOn(windowSize, 'default')
    .mockReturnValue({ width: 1280, height: 900, scale: 1, fontScale: 1 });

const onSelect = jest.fn();
function Days({ days, initial }: { days: string[]; initial?: string }) {
  const [selected, setSelected] = useState(initial ?? days[0]);
  return (
    <DayPicker
      days={days}
      selected={selected}
      countFor={() => 0}
      onSelect={(date) => {
        onSelect(date);
        setSelected(date);
      }}
      panelId="panel"
    />
  );
}

/** The scroll view around the days. */
const scroller = () => {
  let node = screen.getByLabelText('Trip days').parent;
  while (node && !node.props.onScroll) node = node.parent;
  return node!;
};
const measure = (width: number) =>
  fireEvent(scroller(), 'layout', { nativeEvent: { layout: { width, height: 60, x: 0, y: 0 } } });
const swipeTo = (x: number) =>
  fireEvent(scroller(), 'scroll', { nativeEvent: { contentOffset: { x, y: 0 } } });
const lastScroll = () => scrollTo.mock.calls[scrollTo.mock.calls.length - 1]?.[0];

const june = tripDays('2027-06-01', '2027-06-30');

describe('widths', () => {
  it.each([320, 360, 390, 640, 900, 1070])(
    'shows whole days and part of the next at %i',
    (width) => {
      const item = dayWidth(width, 30);
      const shown = (width + 8) / (item + 8);
      expect(shown % 1).toBeGreaterThan(0.2);
      expect(shown % 1).toBeLessThan(0.6);
      expect(item).toBeGreaterThanOrEqual(70);
      expect(item).toBeLessThanOrEqual(120);
    },
  );

  it('fills the strip with a short trip, and has a width before it is measured', () => {
    expect(dayWidth(360, 3)).toBe(114);
    expect(dayWidth(1000, 3)).toBe(120);
    expect(dayWidth(0, 30)).toBe(76);
  });

  it('scrolls only to what is not seen whole, and never past an end', () => {
    // Ten days of 80 with gaps of 8, in 300.
    expect(scrollTarget(1, 80, 300, 0, 10)).toBeNull();
    expect(scrollTarget(5, 80, 300, 0, 10)).toBe(330);
    expect(scrollTarget(0, 80, 300, 500, 10)).toBe(0);
    expect(scrollTarget(9, 80, 300, 0, 10)).toBe(572);
    // Half a card counts as not seen.
    expect(scrollTarget(3, 80, 300, 0, 10)).not.toBeNull();
  });
});

it('brings the selected day into view when it opens', async () => {
  await render(<Days days={june} initial="2027-06-20" />);
  await measure(300);
  const item = dayWidth(300, 30);
  expect(lastScroll()).toEqual({ x: scrollTarget(19, item, 300, 0, 30), animated: false });
});

it('does not move for a first day already seen', async () => {
  await render(<Days days={june} />);
  await measure(300);
  expect(scrollTo).not.toHaveBeenCalled();
});

it('reaches the last day of a trip', async () => {
  await render(<Days days={june} initial="2027-06-30" />);
  await measure(300);
  const item = dayWidth(300, 30);
  expect(lastScroll().x).toBe(30 * (item + 8) - 8 - 300);
});

it('chooses nothing by scrolling, and does not pull the strip back', async () => {
  await render(<Days days={june} />);
  await measure(300);
  await swipeTo(900);
  await swipeTo(1200);
  expect(onSelect).not.toHaveBeenCalled();
  expect(scrollTo).not.toHaveBeenCalled();
  expect(screen.getByRole('tab', { selected: true }).props.id).toBe('panel-2027-06-01');
});

it('brings the selection back after the strip was hidden and measured again', async () => {
  await render(<Days days={june} initial="2027-06-20" />);
  await measure(300);
  await measure(0);
  scrollTo.mockClear();
  await measure(300);
  expect(lastScroll().x).toBeGreaterThan(0);
});

it('has arrows on a wide screen that scroll and choose nothing', async () => {
  wide();
  await render(<Days days={june} />);
  await measure(600);
  const earlier = () => screen.getByRole('button', { name: 'Earlier days' });
  const later = () => screen.getByRole('button', { name: 'Later days' });
  expect(earlier().props.accessibilityState.disabled).toBe(true);

  await fireEvent.press(later());
  const first = lastScroll();
  expect(first.animated).toBe(true);
  expect(first.x).toBeGreaterThan(0);
  expect(earlier().props.accessibilityState.disabled).toBe(false);
  await fireEvent.press(earlier());
  expect(lastScroll().x).toBe(0);
  expect(onSelect).not.toHaveBeenCalled();

  await swipeTo(100_000);
  expect(later().props.accessibilityState.disabled).toBe(true);
});

it('keeps an arrow with nowhere to go focusable and without effect', async () => {
  wide();
  await render(<Days days={tripDays('2027-06-01', '2027-06-03')} />);
  await measure(600);
  for (const name of ['Earlier days', 'Later days']) {
    const arrow = screen.getByRole('button', { name });
    expect(arrow.props.accessibilityState.disabled).toBe(true);
    // Not `disabled`, which would throw the keyboard focus away on the web.
    expect(arrow.props.onStartShouldSetResponder()).toBe(true);
    await userEvent.setup().press(arrow);
  }
  expect(scrollTo).not.toHaveBeenCalled();
});

it('brings the selected day back when the calendar chooses it again', async () => {
  await render(<Days days={june} />);
  await measure(300);
  await swipeTo(1500);
  await fireEvent.press(screen.getByRole('button', { name: 'Jump to a date' }));
  await fireEvent.press(screen.getByRole('button', { name: /^Tuesday 1 June 2027/ }));
  expect(lastScroll()).toEqual({ x: 0, animated: false });
});

it('puts a strip that was hidden where it believes it is, even at the start', async () => {
  await render(<Days days={june} />);
  await measure(300);
  await swipeTo(900);
  await measure(0);
  scrollTo.mockClear();
  await measure(300);
  expect(lastScroll()).toEqual({ x: 0, animated: false });
});

it('names each day in full across months and years, with no month row above the strip', async () => {
  const days = tripDays('2027-12-30', '2028-01-03');
  await render(<Days days={days} />);
  // One row: the strip and the calendar button. The month and year are in each day's name.
  expect(screen.queryByText('December 2027')).toBeNull();
  expect(screen.getByRole('tab', { name: /30 December 2027/ })).toBeTruthy();
  await fireEvent.press(screen.getByRole('tab', { name: /1 January 2028/ }));
  expect(onSelect).toHaveBeenLastCalledWith('2028-01-01');
});

it('shows nothing in the corner of a day without activities', async () => {
  const days = tripDays('2027-06-01', '2027-06-03');
  await render(<Days days={days} />);
  expect(screen.queryByText('–')).toBeNull();
});

it('jumps by the calendar to a day far along, within the trip only, and scrolls there', async () => {
  const days = tripDays('2027-06-01', '2027-07-20');
  await render(<Days days={days} />);
  await measure(300);
  await fireEvent.press(screen.getByRole('button', { name: 'Jump to a date' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Next month' }));
  expect(
    screen.getByRole('button', { name: /21 July 2027/ }).props.accessibilityState.disabled,
  ).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: /^Thursday 15 July 2027/ }));
  expect(onSelect).toHaveBeenLastCalledWith('2027-07-15');
  expect(lastScroll().x).toBeGreaterThan(0);
  expect(screen.queryByLabelText('Calendar for trip day')).toBeNull();
});

it('draws every day of the longest trip', async () => {
  const days = tripDays('2027-01-01', '2028-01-01');
  expect(days).toHaveLength(366);
  await render(<Days days={days} />);
  expect(screen.getAllByRole('tab')).toHaveLength(366);
});
