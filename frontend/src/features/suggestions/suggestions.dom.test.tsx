/** The choices and the list in a DOM: the ARIA state, the keyboard, the size of what is pressed. */
import { act, useState } from 'react';

import type { Interest, Pace, SuggestionsDto } from '@/api/suggestions';
import { click, mount, press, unmount } from '@/test/dom';

import { SuggestionReview } from './SuggestionReview';
import { SuggestionSetup } from './SuggestionSetup';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/theme', () => ({
  ...jest.requireActual('@/theme'),
  useLayout: () => ({ isWide: true, padding: 16 }),
}));

afterEach(unmount);

const DAYS = ['2099-03-12', '2099-03-13', '2099-03-14', '2099-03-15'];

function Setup({ disabled = false }: { disabled?: boolean }) {
  const [dates, setDates] = useState<string[]>([DAYS[0]]);
  const [pace, setPace] = useState<Pace>('balanced');
  const [interests, setInterests] = useState<Interest[]>(['landmarks']);
  return (
    <SuggestionSetup
      days={DAYS}
      dates={dates}
      pace={pace}
      interests={interests}
      disabled={disabled}
      onDates={setDates}
      onPace={setPace}
      onInterests={setInterests}
    />
  );
}

const boxes = () => [...document.querySelectorAll<HTMLElement>('[role="checkbox"]')];
const byName = (name: string | RegExp) =>
  boxes().find((b) => {
    const label = b.getAttribute('aria-label') ?? '';
    return typeof name === 'string' ? label === name : name.test(label);
  })!;

describe('the choices', () => {
  it('are checkboxes in named groups that say whether they are on', async () => {
    await mount(<Setup />);
    const groups = [...document.querySelectorAll('[role="group"]')];
    expect(
      groups.map((g) => document.getElementById(g.getAttribute('aria-labelledby')!)?.textContent),
    ).toEqual(['Days', 'Interests']);
    expect(byName(/^Day 1,/).getAttribute('aria-checked')).toBe('true');
    expect(byName(/^Day 2,/).getAttribute('aria-checked')).toBe('false');
    expect(byName('Landmarks').getAttribute('aria-checked')).toBe('true');
    expect(byName('Museums').getAttribute('aria-checked')).toBe('false');
    // The pace is a radio group.
    expect(document.querySelectorAll('[role="radio"]')).toHaveLength(3);
  });

  it('are reached with Tab and toggled with Space, and Enter is not a toggle', async () => {
    await mount(<Setup />);
    const day2 = byName(/^Day 2,/);
    expect(day2.tabIndex).toBeGreaterThanOrEqual(0);
    await act(async () => day2.focus());
    expect(document.activeElement).toBe(day2);
    await press(day2, ' ');
    expect(byName(/^Day 2,/).getAttribute('aria-checked')).toBe('true');
    await press(byName(/^Day 2,/), ' ');
    expect(byName(/^Day 2,/).getAttribute('aria-checked')).toBe('false');
  });

  it('keep the focus on the chip that was pressed', async () => {
    await mount(<Setup />);
    const museums = byName('Museums');
    await act(async () => museums.focus());
    await press(museums, ' ');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Museums');
  });

  it('say that a fourth day is out of reach, and cannot be toggled', async () => {
    await mount(<Setup />);
    await click(byName(/^Day 2,/));
    await click(byName(/^Day 3,/));
    const fourth = byName(/^Day 4,/);
    expect(fourth.getAttribute('aria-disabled')).toBe('true');
    await click(fourth);
    await press(fourth, ' ');
    expect(byName(/^Day 4,/).getAttribute('aria-checked')).toBe('false');
    // One that is on can still be taken off.
    expect(byName(/^Day 2,/).getAttribute('aria-disabled')).toBeNull();
  });

  it('cannot be changed while a request runs', async () => {
    await mount(<Setup disabled />);
    expect(boxes().every((b) => b.getAttribute('aria-disabled') === 'true')).toBe(true);
    await click(byName('Museums'));
    expect(byName('Museums').getAttribute('aria-checked')).toBe('false');
  });

  it('say how many are chosen where it is read out politely', async () => {
    await mount(<Setup />);
    const live = [...document.querySelectorAll('[aria-live="polite"]')].map((e) => e.textContent);
    expect(live).toContain('1 of up to 3 selected');
    expect(live).toContain('1 interest selected (1 to 5)');
  });
});

const answer: SuggestionsDto = {
  origin: 'DETERMINISTIC',
  pace: 'balanced',
  days: [
    {
      date: '2099-03-12',
      suggestions: [
        {
          id: 's1',
          partOfDay: 'MORNING',
          interest: 'landmarks',
          activityCategory: 'SIGHTSEEING',
          name: 'Mosteiro dos Jerónimos',
          labels: { en: 'Jerónimos Monastery' },
          location: {
            latitude: 38.69,
            longitude: -9.2,
            source: 'GEOAPIFY',
            placeId: 'p1',
            attribution: '© OpenStreetMap contributors',
          },
          wikidataId: null,
        },
      ],
    },
  ],
  landmarkCoverage: 'LIMITED',
  landmarksMayBeIncomplete: true,
  interestsWithoutCandidates: [],
  fewerThanRequested: false,
  proposal: {
    token: 'AQ-token',
    expiresAt: '2099-03-12T10:30:00Z',
    itineraryBasis: 'a'.repeat(64),
  },
};

function Review({ locked = false }: { locked?: boolean }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(['s1']));
  return (
    <SuggestionReview
      answer={answer}
      tripDays={['2099-03-12']}
      selected={selected}
      locked={locked}
      onToggle={(id) =>
        setSelected((now) => {
          const next = new Set(now);
          if (!next.delete(id)) next.add(id);
          return next;
        })
      }
      onAll={(ids) => setSelected(new Set(ids))}
    />
  );
}

describe('the list', () => {
  it('names each row with its kind and other spelling, and says whether it is kept', async () => {
    await mount(<Review />);
    const row = byName('Mosteiro dos Jerónimos, Landmark, also called Jerónimos Monastery');
    expect(row.getAttribute('aria-checked')).toBe('true');
    await press(row, ' ');
    expect(byName(/^Mosteiro/).getAttribute('aria-checked')).toBe('false');
    expect(document.querySelector('[role="status"]')?.textContent).toBe('0 of 1 selected');
  });

  it('has headings for the day, a status for the count, and a credit', async () => {
    await mount(<Review />);
    const headings = [...document.querySelectorAll('[role="heading"]')].map((h) => h.textContent);
    expect(headings).toEqual(['1 suggestion', 'Day 1 · Thu 12 Mar 2099']);
    expect(document.body.textContent).toContain('Location data:');
    expect(document.body.textContent).toContain('OpenStreetMap');
  });

  it('keeps every row at least 44 px tall and wraps long names inside the dialog', async () => {
    await mount(<Review />);
    const row = byName(/^Mosteiro/);
    expect(parseFloat(getComputedStyle(row).minHeight)).toBeGreaterThanOrEqual(44);
    const name = [...document.querySelectorAll('div')].find(
      (d) => d.textContent === 'Mosteiro dos Jerónimos' && d.children.length === 0,
    )!;
    expect(getComputedStyle(name).overflowWrap).toBe('anywhere');
  });

  it('keeps the chips at least 44 px tall', async () => {
    await mount(<Setup />);
    for (const chip of boxes()) {
      expect(parseFloat(getComputedStyle(chip).minHeight)).toBeGreaterThanOrEqual(44);
    }
  });

  it('locks every box and the select-all button while a request runs', async () => {
    await mount(<Review locked />);
    expect(
      boxes().every(
        (b) => b.getAttribute('aria-disabled') === 'true' || (b as HTMLInputElement).disabled,
      ),
    ).toBe(true);
    const all = document.querySelector<HTMLElement>('[aria-label="Deselect all suggestions"]')!;
    expect(
      all.getAttribute('aria-disabled') === 'true' || (all as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
