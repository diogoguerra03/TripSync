import { cleanup, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import type { ActivityDto } from '@/api/activities';
import { DatePickerPanel } from '@/features/trips/DateField';

import { ActivityCard, isNarrowCard, STACKED_CARD_BELOW } from './ActivityCard';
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
    expect(button('Close calendar view')).toBeExpanded();
    focused = [];

    await close();

    expect(screen.queryByLabelText('Calendar for trip day')).toBeNull();
    // The same button, still under the name it had when it was focused (before the re-render).
    expect(focused).toEqual(['Close calendar view']);
  });

  it('is one tab stop on the web, and arrows move without choosing a day', async () => {
    Platform.OS = 'web';
    await render(<Days />);
    const tabs = () => screen.getAllByRole('tab');
    expect(tabs().map((tab) => tab.props.tabIndex)).toEqual([0, -1, -1]);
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

  it('keeps an arrow focusable at the first day, without effect', async () => {
    await render(<Days />);
    expect(button('Previous day')).toBeDisabled();
    expect(takesPresses('Previous day')).toBe(true);
    await userEvent.setup().press(button('Previous day'));
    expect(screen.getByRole('tab', { selected: true }).props.id).toBe('panel-2027-06-01');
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
  const widthOfTime = () => [time().props.style].flat()[0].width;
  const resize = (width: number) =>
    fireEvent(screen.getByLabelText(activity.title), 'layout', layout(width));

  it('is narrow only once measured under the limit', () => {
    expect(isNarrowCard(0)).toBe(false);
    expect(isNarrowCard(262)).toBe(true);
    expect(isNarrowCard(STACKED_CARD_BELOW - 1)).toBe(true);
    expect(isNarrowCard(STACKED_CARD_BELOW)).toBe(false);
  });

  it('puts the time on its own line when narrow, and back beside the title when wide', async () => {
    await render(card());
    expect(widthOfTime()).toBe(60);

    const row = () => Object.assign({}, ...[time().parent!.props.style].flat().filter(Boolean));
    expect(row().flexWrap).toBeUndefined();

    await resize(262);
    expect(widthOfTime()).toBe('100%');
    // The full-width time only goes above the title if the row may wrap.
    expect(row().flexWrap).toBe('wrap');
    // Nothing is lost or moved elsewhere: the time, the status and the menu are all there.
    expect(screen.getByText('next day')).toBeTruthy();
    expect(button(`Status of ${activity.title}: Planned`)).toBeTruthy();
    expect(button(`Actions for ${activity.title}`)).toBeTruthy();

    await resize(640);
    expect(widthOfTime()).toBe(60);
  });

  it('keeps the same buttons when it narrows, so an open menu stays attached', async () => {
    await render(card());
    const names = [`Status of ${activity.title}: Planned`, `Actions for ${activity.title}`];
    const before = names.map((name) => button(name));
    await resize(262);
    // The very same elements, not new ones: the menus are anchored to them.
    names.forEach((name, i) => expect(button(name)).toBe(before[i]));
  });

  it('leaves an activity without a time as it was', async () => {
    await render(card({ startTime: null, endTime: null }));
    await resize(262);
    expect(screen.queryByText('next day')).toBeNull();
    expect(screen.getByText(activity.title)).toBeTruthy();
  });
});
