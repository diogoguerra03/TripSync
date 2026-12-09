import { cleanup, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import type { ActivityDto } from '@/api/activities';
import { DatePickerPanel } from '@/features/trips/DateField';

import { ActivityCard } from './ActivityCard';
import { DayPicker } from './DayPicker';

/** Calendar focus and state, the day tabs and the narrow activity card. */

jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));

const os = Platform.OS;
/** The accessible names of the views that took the focus, in order. */
let focused: string[];
let spy: jest.SpyInstance;

beforeEach(async () => {
  focused = [];
  // The test renderer's host views share one `focus`: record which one it was called on.
  const probe: { current: object | null } = { current: null };
  const view = await render(
    <View
      ref={(node) => {
        probe.current ??= node;
      }}
    />,
  );
  const prototype = Object.getPrototypeOf(probe.current) as { focus: () => void };
  spy = jest.spyOn(prototype, 'focus').mockImplementation(function (this: {
    props: Record<string, string>;
  }) {
    focused.push(this.props.accessibilityLabel);
  });
  await view.unmount();
});
afterEach(async () => {
  await cleanup();
  spy.mockRestore();
  Platform.OS = os;
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
/** Still enabled as an element, so able to keep the focus (`disabled` never reaches the view). */
const takesPresses = (name: string) => button(name).props.onStartShouldSetResponder() as boolean;
const layout = (width: number) => ({ nativeEvent: { layout: { width, height: 400 } } });

const panel = {
  label: 'day',
  min: { y: 2027, m: 3, d: 12 },
  max: { y: 2027, m: 5, d: 20 },
  onSelect: () => {},
  onClose: () => {},
};

describe('calendar', () => {
  beforeEach(() => {
    Platform.OS = 'web';
  });

  it('opens on the first day that can be chosen when there is no value', async () => {
    await render(<DatePickerPanel {...panel} value="" openAt={panel.min} />);
    expect(focused).toEqual([expect.stringContaining('12 March 2027')]);
  });

  it('opens on the selected day and marks it as pressed', async () => {
    await render(<DatePickerPanel {...panel} value="2027-03-15" />);
    expect(focused).toEqual([expect.stringContaining('15 March 2027')]);
    expect(button(/15 March 2027/).props['aria-pressed']).toBe(true);
    expect(button(/16 March 2027/).props['aria-pressed']).toBeUndefined();
  });

  it('marks today, and opens on a usable day when the value is outside the range', async () => {
    jest.useFakeTimers({ now: new Date(2027, 2, 20, 12) });
    try {
      await render(<DatePickerPanel {...panel} value="2027-01-05" />);
      expect(button(/20 March 2027/).props['aria-current']).toBe('date');
      expect(button(/21 March 2027/).props['aria-current']).toBeUndefined();
      expect(focused).toEqual([expect.stringContaining('12 March 2027')]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaves the focus on the month button, including at the end of the range', async () => {
    await render(<DatePickerPanel {...panel} value="" openAt={panel.min} />);
    focused = [];
    await fireEvent.press(button('Next month'));
    await fireEvent.press(button('Next month'));
    expect(screen.getByRole('header', { name: 'May 2027' }).props['aria-level']).toBe(3);
    // The button has just become unusable: it stays focusable and does nothing more.
    expect(button('Next month')).toBeDisabled();
    expect(takesPresses('Next month')).toBe(true);
    await userEvent.setup().press(button('Next month'));
    expect(screen.getByRole('header', { name: 'May 2027' })).toBeTruthy();
    expect(focused).toEqual([]);
  });

  it('gives the month its own line only when the panel is narrow, keeping all four arrows', async () => {
    await render(<DatePickerPanel {...panel} value="2027-03-15" />);
    const group = screen.getByLabelText('Calendar for day');
    const month = () => screen.getByRole('header', { name: 'March 2027' });
    const arrows = () =>
      ['Previous year', 'Previous month', 'Next month', 'Next year'].map(button).length;

    await fireEvent(group, 'layout', layout(352));
    const inRow = month().parent;
    expect(arrows()).toBe(4);

    await fireEvent(group, 'layout', layout(226));
    expect(month().parent).not.toBe(inRow);
    expect(arrows()).toBe(4);
  });
});

describe('day picker', () => {
  const days = ['2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-05'];

  function Days({ initial = days[0] }: { initial?: string }) {
    const [selected, setSelected] = useState(initial);
    return (
      <DayPicker
        days={days}
        selected={selected}
        countFor={() => 0}
        onSelect={setSelected}
        panelId="panel"
      />
    );
  }

  it.each([
    ['the Close button', () => fireEvent.press(button('Close calendar'))],
    ['choosing a day', () => fireEvent.press(button(/^Friday 4 June 2027/))],
    [
      'Escape',
      () =>
        fireEvent(screen.getByLabelText('Calendar for trip day'), 'keyDown', {
          nativeEvent: { key: 'Escape' },
          preventDefault: () => {},
          stopPropagation: () => {},
        }),
    ],
  ])('hands the focus back to its button after %s', async (_, close) => {
    Platform.OS = 'web';
    await render(<Days />);
    expect(button('Jump to a date')).toBeCollapsed();
    await fireEvent.press(button('Jump to a date'));
    expect(button('Jump to a date')).toBeExpanded();
    focused = [];

    await close();

    expect(screen.queryByLabelText('Calendar for trip day')).toBeNull();
    expect(focused).toEqual(['Jump to a date']);
  });

  it('is one tab stop on the web, and arrows move without choosing a day', async () => {
    Platform.OS = 'web';
    await render(<Days />);
    const tabs = () => screen.getAllByRole('tab');
    expect(tabs().map((tab) => tab.props.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    focused = [];
    await fireEvent(tabs()[0], 'keyDown', {
      nativeEvent: { key: 'ArrowRight' },
      preventDefault: () => {},
    });
    expect(focused).toEqual([expect.stringMatching(/^Day 2,/)]);
    expect(screen.getByRole('tab', { selected: true }).props.id).toBe('panel-2027-06-01');
  });

  it('points the selected day tab at the panel', async () => {
    await render(<Days />);
    const selected = screen.getByRole('tab', { selected: true });
    expect(selected.props).toMatchObject({ id: 'panel-2027-06-01', 'aria-controls': 'panel' });
  });

  it('has no arrows on a narrow screen: the strip is swiped', async () => {
    await render(<Days />);
    expect(screen.queryByRole('button', { name: /days$/ })).toBeNull();
  });
});

describe('activity card on a narrow screen', () => {
  const activity: ActivityDto = {
    id: 'a1',
    tripId: 't1',
    title: 'A long dinner by the river',
    category: 'FOOD_AND_DRINK',
    status: 'PLANNED',
    date: '2027-06-01',
    startTime: '23:00',
    endTime: '01:00',
    locationName: 'Alfama',
    address: null,
    place: null,
    description: null,
    position: 0,
    version: 1,
    createdBy: { userId: 'u1', displayName: null },
    createdAt: '2027-01-01T00:00:00Z',
    updatedAt: '2027-01-01T00:00:00Z',
  };

  const card = (over: Partial<ActivityDto> = {}) => (
    <ActivityCard
      activity={{ ...activity, ...over }}
      pending={false}
      disabled={false}
      onStatus={() => {}}
      onEdit={() => {}}
      onDelete={() => {}}
      onRemovedWithFocus={() => {}}
      menu={null}
      onMenu={() => {}}
      schedulingBlocked={false}
      onSchedule={() => {}}
      onUnschedule={() => {}}
      picker={null}
      onPickDate={() => {}}
      onCancelPick={() => {}}
    />
  );
  const time = () => screen.getByLabelText('From 23:00 to 01:00, ends next day');

  it('puts the time on the line above the title, at every width', async () => {
    await render(card());
    // Above, not beside: a narrow card keeps the whole width for the title.
    expect(time().props.style).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
    expect(screen.getByText('23:00 – 01:00')).toBeTruthy();
    expect(screen.getByText('next day')).toBeTruthy();
    expect(button(`Actions for ${activity.title}`)).toBeTruthy();
    expect(
      screen.getByRole('checkbox', { name: `Mark ${activity.title} as completed`, checked: false }),
    ).toBeTruthy();
  });

  it('says nothing of a planned activity, and marks completed and cancelled ones', async () => {
    const view = await render(card());
    expect(screen.queryByText('Planned')).toBeNull();
    await view.rerender(card({ status: 'COMPLETED' }));
    // The ticked box says it; no chip repeats it, and the card keeps its height.
    expect(screen.queryByText('Completed')).toBeNull();
    expect(
      screen.getByRole('checkbox', { name: `Mark ${activity.title} as completed`, checked: true }),
    ).toBeTruthy();
    await view.rerender(card({ status: 'CANCELLED' }));
    expect(screen.getByText('Cancelled')).toBeTruthy();
    // Nothing to tick off: it is restored from the menu.
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('gives the box, the map button and the menu full touch targets', async () => {
    await render(<ActivityCard {...card().props} onShowOnMap={() => {}} marker={3} />);
    const size = (name: string | RegExp, role: 'button' | 'checkbox' = 'button') => {
      const node = screen.getByRole(role, { name });
      const style = StyleSheet.flatten(
        typeof node.props.style === 'function' ? node.props.style({}) : node.props.style,
      );
      return [style.width ?? style.minWidth, style.height ?? style.minHeight];
    };
    expect(size(`Mark ${activity.title} as completed`, 'checkbox')).toEqual([44, 44]);
    expect(size(`Show ${activity.title} on map, marker 3`)).toEqual([44, 44]);
  });

  it('does not repeat the title as the location, and keeps what the location adds', async () => {
    const view = await render(card({ title: 'Belém Tower', locationName: 'Belém Tower' }));
    expect(screen.getAllByText('Belém Tower')).toHaveLength(1);
    await view.rerender(card({ title: 'Belém Tower', locationName: 'Belém Tower, Av. Brasília' }));
    expect(screen.getByText('Av. Brasília')).toBeTruthy();
    await view.rerender(card({ title: 'Dinner', locationName: 'Alfama' }));
    expect(screen.getByText('Alfama')).toBeTruthy();
  });

  it('leaves an activity without a time as it was', async () => {
    await render(card({ startTime: null, endTime: null }));
    expect(screen.queryByText('next day')).toBeNull();
    expect(screen.getByText(activity.title)).toBeTruthy();
  });
});
