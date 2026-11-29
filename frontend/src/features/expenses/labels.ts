import type { ComponentProps } from 'react';

import type { ExpenseCategory, FinancePersonDto } from '@/api/finance';
import type { Icon } from '@/components/Icon';

import { formatMoney, type Currency } from './money';

type IconName = ComponentProps<typeof Icon>['name'];

export const EXPENSE_CATEGORY: Record<ExpenseCategory, { label: string; icon: IconName }> = {
  ACCOMMODATION: { label: 'Accommodation', icon: 'bed-outline' },
  TRANSPORT: { label: 'Transport', icon: 'car-outline' },
  FOOD_AND_DRINK: { label: 'Food and drink', icon: 'restaurant-outline' },
  ACTIVITIES: { label: 'Activities', icon: 'ticket-outline' },
  SHOPPING: { label: 'Shopping', icon: 'bag-handle-outline' },
  OTHER: { label: 'Other', icon: 'ellipsis-horizontal-circle-outline' },
};

export type Names = (participantId: string) => string;

/**
 * What to call each participant. Two people may share a name, so the viewer is marked "(you)" and
 * those who left "(former member)".
 */
export function namesOf(
  participants: readonly FinancePersonDto[],
  myParticipantId: string | null,
): Names {
  const known = new Map(
    participants.flatMap((p) => (p.participantId === null ? [] : [[p.participantId, p] as const])),
  );
  return (id) => {
    const person = known.get(id);
    if (!person) return 'Someone';
    if (id === myParticipantId) return `${person.displayName} (you)`;
    return person.currentMember ? person.displayName : `${person.displayName} (former member)`;
  };
}

/** A balance in words: never told by colour alone. */
export function balanceText(
  balance: number,
  currency: Currency,
  digits: number,
  subject: 'you' | 'they',
): string {
  const amount = formatMoney(Math.abs(balance), currency, digits);
  if (balance === 0) return subject === 'you' ? 'You’re settled up' : 'Settled up';
  if (balance > 0) return subject === 'you' ? `You’re owed ${amount}` : `Is owed ${amount}`;
  return subject === 'you' ? `You owe ${amount}` : `Owes ${amount}`;
}
