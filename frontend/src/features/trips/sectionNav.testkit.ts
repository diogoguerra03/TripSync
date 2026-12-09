/**
 * Test support: a trip's sections are reached differently at different widths. Wide screens show a
 * tab per section; phones show the trip's floating bar (Overview, Itinerary, Bookings, Expenses)
 * and More, whose sheet holds Checklists and Members. These helpers go through whichever is on
 * screen, as a user would, so a test about a section does not depend on the window's width.
 */
import { fireEvent, screen, within } from '@testing-library/react-native';

const SECTION_NAMES = ['Overview', 'Itinerary', 'Bookings', 'Expenses', 'Checklists', 'Members'];

const tabFor = (name: string) => screen.queryByRole('tab', { name });
const tripBar = () => screen.queryByLabelText('Trip sections');
const MORE = /^More/;

/** Shows a section: its tab, its item in the trip's bar, or More and then its item in the sheet. */
export async function openSection(name: string): Promise<void> {
  const tab = tabFor(name);
  if (tab) {
    await fireEvent.press(tab);
    return;
  }
  const bar = tripBar();
  if (!bar) throw new Error(`No way to the section "${name}" on screen`);
  const item = within(bar).queryByRole('button', { name });
  if (item) {
    await fireEvent.press(item);
    return;
  }
  await fireEvent.press(within(bar).getByRole('button', { name: MORE }));
  const sheet = await screen.findByTestId('trip-more-sheet');
  await fireEvent.press(within(sheet).getByRole('button', { name }));
}

/** The section shown, as the navigation says it (the selected tab, or the bar's current item). */
export function currentSection(): string | null {
  for (const name of SECTION_NAMES) {
    if (tabFor(name)?.props.accessibilityState?.selected) return name;
  }
  const bar = tripBar();
  if (!bar) return null;
  const current = within(bar)
    .queryAllByRole('button')
    .find((button) => button.props['aria-current'] === 'page');
  if (!current) return null;
  const label: string = current.props.accessibilityLabel;
  // More stands for the section shown from its sheet: "More, Checklists".
  return label.startsWith('More, ') ? label.slice('More, '.length) : label;
}

/** Every section the navigation offers, in order: the tabs, or the bar's and then More's. */
export async function sectionNames(): Promise<string[]> {
  const tabs = screen.queryAllByRole('tab').map((tab) => tab.props.accessibilityLabel as string);
  if (tabs.some((name) => SECTION_NAMES.includes(name))) {
    return tabs.filter((name) => SECTION_NAMES.includes(name));
  }
  const bar = tripBar();
  if (!bar) return [];
  const inBar = within(bar)
    .getAllByRole('button')
    .map((button) => button.props.accessibilityLabel as string)
    .filter((name) => !MORE.test(name));
  await fireEvent.press(within(bar).getByRole('button', { name: MORE }));
  const sheet = await screen.findByTestId('trip-more-sheet');
  const inMore = within(sheet)
    .getAllByRole('button')
    .map((button) => button.props.accessibilityLabel as string)
    .filter((name) => SECTION_NAMES.includes(name));
  await fireEvent.press(within(sheet).getByRole('button', { name: 'Close' }));
  return [...inBar, ...inMore];
}
