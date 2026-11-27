/** Phase 6.4, in a DOM: the combobox, its keys against the dialog and the form, and the links. */
import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

import { searchPlaces } from '@/api/places';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { FeedbackProvider } from '@/components/feedback';
import { ModalSheet } from '@/components/ModalSheet';
import { TextField } from '@/components/TextField';
import { click, focus, mount, named, unmount } from '@/test/dom';

import { PlaceSearchField } from './PlaceSearchField';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'u1' } }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/places', () => ({ searchPlaces: jest.fn() }));

const item = (name: string) => ({
  name,
  address: `${name} street`,
  category: null,
  resultType: null,
  city: null,
  country: null,
  place: {
    latitude: 1,
    longitude: 2,
    source: 'GEOAPIFY' as const,
    placeId: name,
    attribution: 'A source',
  },
});
const onSelect = jest.fn();
const onClose = jest.fn();
const onSubmit = jest.fn();
let client = createQueryClient({ retryDelay: 0 });

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(searchPlaces).mockResolvedValue({
    items: [item('Alpha'), item('Beta')],
    attribution: [{ text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' }],
  });
  onSelect.mockReset();
  onClose.mockReset();
  onSubmit.mockReset();
  client = createQueryClient({ retryDelay: 0 });
});
afterEach(async () => {
  await unmount();
  clearQueryClient(client);
  jest.useRealTimers();
});

const wait = async (ms = 400) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
};

const input = () => named('Search for a place') as HTMLInputElement;

async function typeInto(text: string) {
  await focus(input());
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(input(), text);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await wait();
}

/** A key on the input; true when nothing refused its default. */
async function key(name: string) {
  let allowed = true;
  await act(async () => {
    allowed = input().dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }),
    );
  });
  await wait(1);
  return allowed;
}

async function open() {
  await mount(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <ModalSheet title="Add activity" onClose={onClose}>
          <PlaceSearchField
            userId="u1"
            tripId="t1"
            active
            editable
            onSelect={onSelect}
            onTripLost={() => {}}
          />
          <TextField label="Location name" onSubmitEditing={onSubmit} />
        </ModalSheet>
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await wait(50);
}

const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
const list = () => document.querySelector<HTMLElement>('[role="listbox"]');
const attr = (name: string) => input().getAttribute(name);

it('is a combobox that controls a named listbox only while it is there', async () => {
  await open();
  expect(attr('role')).toBe('combobox');
  expect(attr('aria-expanded')).toBe('false');
  expect(attr('aria-controls')).toBeNull();
  expect(attr('aria-autocomplete')).toBe('list');

  await typeInto('alp');

  expect(attr('aria-expanded')).toBe('true');
  expect(attr('aria-controls')).toBe(list()!.id);
  expect(list()!.getAttribute('aria-label')).toBe('Place suggestions');
  expect(options().map((o) => o.getAttribute('aria-label'))).toEqual([
    'Alpha, Alpha street',
    'Beta, Beta street',
  ]);
  expect(options().map((o) => o.getAttribute('tabindex'))).toEqual(['-1', '-1']);
  expect(attr('aria-activedescendant')).toBeNull();
});

it('moves the active option with the arrows while the focus stays in the input', async () => {
  await open();
  await typeInto('alp');
  const active = () => [
    attr('aria-activedescendant'),
    options().map((o) => o.getAttribute('aria-selected')),
  ];

  expect(await key('ArrowDown')).toBe(false); // the caret does not move
  expect(active()).toEqual([options()[0].id, ['true', 'false']]);
  await key('ArrowDown');
  expect(active()).toEqual([options()[1].id, ['false', 'true']]);
  await key('ArrowDown');
  expect(active()[0]).toBe(options()[0].id);
  await key('ArrowUp');
  expect(active()[0]).toBe(options()[1].id);
  expect(document.activeElement).toBe(input());
});

it('ArrowUp from nothing goes to the last option, and typing reopens a dismissed list', async () => {
  await open();
  await typeInto('alp');
  await key('ArrowUp');
  expect(attr('aria-activedescendant')).toBe(options()[1].id);
  await key('Escape');
  await typeInto('alpha');
  expect(list()).not.toBeNull();
});

it('a highlight does not carry over to the results of another text', async () => {
  await open();
  await typeInto('alp');
  await key('ArrowDown');
  await typeInto('bet');

  expect(attr('aria-activedescendant')).toBeNull();
  await key('Enter');
  expect(onSelect).not.toHaveBeenCalled();
});

it('Escape on a control beside the results closes them, not the dialog', async () => {
  await open();
  await typeInto('alp');
  const clear = named('Clear search');
  await focus(clear);
  await act(async () => {
    clear.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
  await wait(1);
  expect(list()).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

it('Enter chooses the active option and submits nothing', async () => {
  await open();
  await typeInto('alp');

  expect(await key('Enter')).toBe(false); // nothing active: still refused
  expect(onSelect).not.toHaveBeenCalled();
  await key('ArrowDown');
  await key('Enter');

  expect(onSelect).toHaveBeenCalledWith(item('Alpha'));
  expect(onSubmit).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(list()).toBeNull();
  expect(input().value).toBe('');
  expect(document.activeElement).toBe(input());
});

it('Escape closes the results first and only then the dialog', async () => {
  await open();
  await typeInto('alp');

  await key('Escape');
  expect(list()).toBeNull();
  expect(attr('aria-expanded')).toBe('false');
  expect(onClose).not.toHaveBeenCalled();

  await key('ArrowDown'); // opens again
  expect(list()).not.toBeNull();
  await key('Escape');
  expect(onClose).not.toHaveBeenCalled();
  await key('Escape');
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('keeps the focus while results arrive, and a mouse press does not take it', async () => {
  await open();
  await typeInto('alp');
  expect(document.activeElement).toBe(input());

  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  await act(async () => {
    options()[1].dispatchEvent(down);
  });
  expect(down.defaultPrevented).toBe(true);
  await click(options()[1]);
  expect(onSelect).toHaveBeenCalledWith(item('Beta'));
});

it('credits the results with real links that open apart', async () => {
  await open();
  await typeInto('alp');

  const link = document.querySelector<HTMLAnchorElement>('a[href="https://www.geoapify.com/"]')!;
  expect(link.textContent).toBe('Powered by Geoapify');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toContain('noopener');
  // Outside the listbox, which holds options only.
  expect(list()!.contains(link)).toBe(false);
});
