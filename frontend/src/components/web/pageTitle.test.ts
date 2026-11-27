import { act, cleanup, renderHook } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { usePageTitle } from './pageTitle';

/**
 * The title across history entries. `document.title` alone proves nothing here: the tab shows the
 * title stored on the current history entry, which is what the stand-in below models. A title
 * written belongs to the entry the browser is on, setting the same text again changes nothing, and
 * going to another entry brings back the name stored there. The router moves the history after
 * React has rendered: a push in a microtask, a Back some time later, followed by `popstate`.
 */

let entries: { title: string }[];
let index: number;
let text: string;
let arrivals: (() => void)[];

const tab = () => entries[index].title;
const push = () => {
  entries.splice(index + 1, Infinity, { title: tab() });
  index += 1;
};
const go = (delta: number) => {
  index += delta;
  arrivals.forEach((listener) => listener());
};

const os = Platform.OS;
const host = globalThis as unknown as Record<string, unknown>;
const page = window as unknown as Record<string, unknown>;
const original = {
  document: host.document,
  add: page.addEventListener,
  remove: page.removeEventListener,
};

beforeEach(() => {
  jest.useFakeTimers();
  Platform.OS = 'web';
  entries = [{ title: '' }];
  index = 0;
  text = '';
  arrivals = [];
  host.document = {
    get title() {
      return text;
    },
    set title(value: string) {
      if (value === text) return;
      text = value;
      entries[index].title = value;
    },
  };
  page.addEventListener = (type: string, listener: () => void) => {
    if (type === 'popstate') arrivals.push(listener);
  };
  page.removeEventListener = (_type: string, listener: () => void) => {
    arrivals = arrivals.filter((other) => other !== listener);
  };
});
afterEach(async () => {
  await cleanup();
  jest.useRealTimers();
  Platform.OS = os;
  host.document = original.document;
  page.addEventListener = original.add;
  page.removeEventListener = original.remove;
});

const settle = () => act(async () => void jest.advanceTimersByTime(10));

type Address = { path: string; section?: string };
const mount = async (initialProps: Address) => {
  const hook = await renderHook(({ path, section }: Address) => usePageTitle(path, section), {
    initialProps,
  });
  await settle();
  return hook;
};
type Hook = Awaited<ReturnType<typeof mount>>;

/** Opening a dialog: React renders the new address, then the router pushes an entry. */
async function open(hook: Hook, to: Address) {
  await hook.rerender(to);
  push();
  await settle();
}
/** Closing it: React renders the address under it, and the browser gets back there afterwards. */
async function close(hook: Hook, to: Address) {
  await hook.rerender(to);
  await settle();
  await act(async () => go(-1));
  await settle();
}

const ITINERARY = { path: '/trips/t1', section: 'itinerary' };

it.each<[string, Address, Address, string, string]>([
  ['Add activity', ITINERARY, { path: '/trips/t1/activities/new' }, 'Add activity', 'Itinerary'],
  ['Edit activity', ITINERARY, { path: '/trips/t1/activities/a1' }, 'Edit activity', 'Itinerary'],
  ['Create trip', { path: '/' }, { path: '/trips/new' }, 'New trip', 'My Trips'],
  ['Edit trip', { path: '/trips/t1' }, { path: '/trips/t1/edit' }, 'Edit trip', 'Trip'],
  [
    'Invite',
    { path: '/trips/t1', section: 'members' },
    { path: '/trips/t1/invite' },
    'Invite',
    'Members',
  ],
])('shows the page’s own title again after the %s dialog', async (_, under, dialog, over, back) => {
  const hook = await mount(under);
  expect(tab()).toBe(`${back} | TripSync`);

  await open(hook, dialog);
  expect(tab()).toBe(`${over} | TripSync`);
  // The page underneath has kept its name.
  expect(entries[0].title).toBe(`${back} | TripSync`);

  await close(hook, under);
  expect(tab()).toBe(`${back} | TripSync`);
  expect(text).toBe(`${back} | TripSync`);
});

it('renames an entry that was given the wrong title, though the document already reads right', async () => {
  const hook = await mount(ITINERARY);
  await open(hook, { path: '/trips/t1/activities/new' });
  entries[0].title = 'Add activity | TripSync';

  await close(hook, ITINERARY);
  expect(tab()).toBe('Itinerary | TripSync');
});

it('follows the browser’s Back and Forward, where the history moves before React renders', async () => {
  const hook = await mount(ITINERARY);
  await open(hook, { path: '/trips/t1/activities/new' });

  await act(async () => go(-1));
  await hook.rerender(ITINERARY);
  await settle();
  expect(tab()).toBe('Itinerary | TripSync');

  await act(async () => go(1));
  await hook.rerender({ path: '/trips/t1/activities/new' });
  await settle();
  expect(tab()).toBe('Add activity | TripSync');
});

it('stops listening when it goes', async () => {
  const hook = await mount(ITINERARY);
  expect(arrivals).toHaveLength(1);
  await hook.unmount();
  expect(arrivals).toHaveLength(0);
});

it('touches nothing on native', async () => {
  Platform.OS = os;
  await mount(ITINERARY);
  expect(text).toBe('');
  expect(arrivals).toHaveLength(0);
});
