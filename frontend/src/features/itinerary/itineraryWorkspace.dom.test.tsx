/** Phase 6.6 in a DOM: where the keyboard and the page go, and what an account change forgets. */
import { act, useEffect, useState } from 'react';

import type { ActivityDto } from '@/api/activities';
import { click, focus, focused, mount, named, unmount } from '@/test/dom';

import { ActivityCard } from './ActivityCard';
import { ItineraryMap } from './ItineraryMap';
import { useMapWorkspace, type MapWorkspace } from './useMapWorkspace';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
let mockPress: (key: string) => void = () => {};
jest.mock('@/features/maps/TripMap', () => ({
  mapSupported: true,
  TripMap: (props: { onPressPlace: (key: string) => void }) => {
    mockPress = props.onPressPlace;
    return null;
  },
}));

const scrolled = jest.fn();
beforeAll(() => {
  Element.prototype.scrollIntoView = function (this: Element, options) {
    scrolled(this.getAttribute('aria-label'), options);
  };
});
beforeEach(() => scrolled.mockReset());
afterEach(unmount);

const at = (n: number) => ({
  latitude: n,
  longitude: n,
  source: 'GEOAPIFY' as const,
  placeId: null,
  attribution: null,
});
const activity = (id: string, title: string, n: number): ActivityDto => ({
  id,
  tripId: 't1',
  title,
  description: null,
  category: 'OTHER',
  date: '2099-03-12',
  startTime: null,
  endTime: null,
  locationName: null,
  address: null,
  place: at(n),
  status: 'PLANNED',
  position: 0,
  version: 0,
  createdBy: { userId: 'u', displayName: null },
  createdAt: '',
  updatedAt: '',
});
const activities = [activity('a', 'Alpha', 1), activity('b', 'Beta', 2), activity('c', 'Gamma', 2)];
const dates = { startDate: '2099-03-12', endDate: '2099-03-14' };

let workspace: MapWorkspace;
function Panel({ owner = 'u1', request = 0 }: { owner?: string; request?: number }) {
  const map = useMapWorkspace(owner, activities, dates, '2099-03-12');
  useEffect(() => {
    workspace = map;
  });
  return (
    <ItineraryMap
      key={owner}
      map={map}
      activities={activities}
      day="2099-03-12"
      visible
      height={300}
      summary
      onPicked={() => {}}
      onEdit={() => {}}
      focusRequest={request}
    />
  );
}

const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('button, [role="button"]')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent) === name,
  )!;
const press = async (name: string) => {
  await focus(button(name));
  await click(button(name));
};
const activeText = () => document.activeElement?.textContent ?? '';

it('takes the keyboard and the page to the map when asked to', async () => {
  const view = await mount(<Panel />);
  expect(scrolled).not.toHaveBeenCalled();
  await view.rerender(<Panel request={1} />);
  expect(activeText()).toContain('Selected day');
  expect(scrolled).toHaveBeenCalledWith(null, { block: 'start' });
});

it('goes to the list of a shared marker, and back to the list button after it', async () => {
  await mount(<Panel />);
  await act(async () => mockPress('2.000000,2.000000'));
  expect(focused()).toBe('Activities at this place');
  await press('Close list');
  expect(activeText()).toBe('Activities on the map (3)');
});

it('returns to the list button after a choice, and to the map after clearing it', async () => {
  await mount(<Panel />);
  await press('Activities on the map (3)');
  await press('Select 1. Alpha');
  expect(activeText()).toBe('Activities on the map (3)');
  await press('Clear selection');
  expect(activeText()).toContain('Selected day');
  expect(workspace.selected).toBeNull();
});

it('forgets scope, selection and the open list for another account', async () => {
  const view = await mount(<Panel />);
  await act(async () => workspace.setScope('trip'));
  await act(async () => workspace.show('a'));
  await act(async () => mockPress('2.000000,2.000000'));
  expect([workspace.scope, workspace.selected?.activityId, workspace.open?.key]).toEqual([
    'trip',
    'a',
    '2.000000,2.000000',
  ]);
  await view.rerender(<Panel owner="u2" />);
  expect([workspace.scope, workspace.selected, workspace.open, workspace.requests]).toEqual([
    'day',
    null,
    null,
    0,
  ]);
});

function Card({ reveal }: { reveal: boolean }) {
  const [done, setDone] = useState(0);
  return (
    <>
      <button aria-label="elsewhere">{done}</button>
      <ActivityCard
        activity={activities[0]}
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
        onShowOnMap={() => {}}
        marker={1}
        reveal={reveal}
        onRevealed={() => setDone((n) => n + 1)}
      />
    </>
  );
}

it('scrolls a revealed card only as far as needed, once, without moving the focus', async () => {
  const view = await mount(<Card reveal={false} />);
  await focus(named('elsewhere'));
  expect(scrolled).not.toHaveBeenCalled();
  await view.rerender(<Card reveal />);
  expect(scrolled.mock.calls).toEqual([['Alpha', { block: 'nearest' }]]);
  expect(named('elsewhere').textContent).toBe('1');
  expect(focused()).toBe('elsewhere');
  // A card that is not told about the choice says nothing of being pressed or not.
  expect(named('Show Alpha on map, marker 1').hasAttribute('aria-pressed')).toBe(false);
});
