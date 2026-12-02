/**
 * Starting points for a new checklist. They live in the app: their items are sent as the first
 * items of an ordinary checklist (at most 50), and nothing afterwards remembers the template.
 */
export type Template = {
  value: 'blank' | 'packing' | 'departure' | 'essentials';
  label: string;
  /** The title the checklist starts with. */
  title: string;
  items: readonly string[];
};

export const TEMPLATES: readonly Template[] = [
  { value: 'blank', label: 'Blank', title: '', items: [] },
  {
    value: 'packing',
    label: 'Packing list',
    title: 'Packing list',
    items: [
      'Clothes for each day',
      'Sleepwear',
      'Comfortable shoes',
      'Jacket or warm layer',
      'Toiletries',
      'Medication',
      'Phone and charger',
      'Power adapter',
    ],
  },
  {
    value: 'departure',
    label: 'Before departure',
    title: 'Before departure',
    items: [
      'Check passports and ID cards',
      'Check visa and entry requirements',
      'Arrange travel insurance',
      'Confirm transport and accommodation',
      'Check in online',
      'Tell your bank about the trip',
      'Download offline maps',
      'Lock up and switch things off at home',
    ],
  },
  {
    value: 'essentials',
    label: 'Travel essentials',
    title: 'Travel essentials',
    items: [
      'Passport or ID card',
      'Tickets and boarding passes',
      'Accommodation details',
      'Payment cards and some cash',
      'Insurance details',
      'Emergency contacts',
      'Phone charger',
    ],
  },
];
