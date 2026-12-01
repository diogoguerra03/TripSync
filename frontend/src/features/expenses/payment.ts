/**
 * The rules of recording a payment, as the form needs them. The server is the authority for all of
 * them; nothing here pays anything.
 */
import type {
  FinanceSummaryDto,
  PreparedMemberDto,
  SettlementDto,
  SettlementInput,
} from '@/api/finance';
import { normalizeDateText, parseIsoParts } from '@/features/trips/dates';

import type { Candidate } from './ParticipantRows';
import { byId, moneyProblemMessage, parseMoney, type Currency } from './money';
import { PAYMENT_NOT_YOURS_MESSAGE } from './messages';

export const NOTE_MAX = 200;

export type PaymentDraft = {
  from: string;
  to: string;
  amount: string;
  date: string;
  note: string;
};

export type PaymentErrors = Partial<Record<keyof PaymentDraft, string>>;

/**
 * Who may be named: the current members who have an identity, and those who left while something is
 * still open between them and the group.
 */
export function paymentPeople(
  summary: FinanceSummaryDto,
  prepared: PreparedMemberDto[] | null,
): Candidate[] {
  const current = new Map<string, string>();
  prepared?.forEach((m) => current.set(m.participantId, m.displayName));
  const former: Candidate[] = [];
  for (const person of summary.participants) {
    const id = person.participantId;
    if (id === null) continue;
    if (person.currentMember) current.set(id, person.displayName);
    else {
      current.delete(id);
      if (person.balanceMinor !== 0) {
        former.push({ id, name: person.displayName, former: true });
      }
    }
  }
  const mine = myParticipantId(summary, prepared);
  return [
    ...[...current].map(([id, name]) => ({
      id,
      name: id === mine ? `${name} (you)` : name,
      former: false,
    })),
    ...former.sort((a, b) => byId(a.id, b.id)),
  ];
}

export function myParticipantId(
  summary: FinanceSummaryDto,
  prepared: PreparedMemberDto[] | null,
): string | null {
  return (
    summary.me.participantId ??
    prepared?.find((m) => m.userId === summary.me.userId)?.participantId ??
    null
  );
}

/** The owner records between any two; anybody else only what they paid or received. */
export const mayRecord = (isOwner: boolean, me: string | null, from: string, to: string): boolean =>
  isOwner || (me !== null && (from === me || to === me));

export function buildPayment(
  values: PaymentDraft,
  currency: Currency,
  digits: number,
  eligible: ReadonlySet<string>,
  isOwner: boolean,
  me: string | null,
): { ok: true; input: SettlementInput } | { ok: false; errors: PaymentErrors } {
  const errors: PaymentErrors = {};
  const amount = parseMoney(values.amount, digits);
  if (!amount.ok) errors.amount = moneyProblemMessage(amount.problem, digits);
  if (!values.from) errors.from = 'Choose who paid.';
  else if (!eligible.has(values.from)) errors.from = 'This person can’t be chosen any more.';
  if (!values.to) errors.to = 'Choose who was paid.';
  else if (values.to === values.from) errors.to = 'Choose two different people.';
  else if (!eligible.has(values.to)) errors.to = 'This person can’t be chosen any more.';
  else if (!errors.from && !mayRecord(isOwner, me, values.from, values.to)) {
    errors.to = PAYMENT_NOT_YOURS_MESSAGE;
  }
  const date = normalizeDateText(values.date);
  const dated = parseIsoParts(date) !== null;
  if (!dated) errors.date = 'Enter a date as YYYY-MM-DD.';
  const note = values.note.trim();
  if (note.length > NOTE_MAX) errors.note = `Use at most ${NOTE_MAX} characters.`;
  if (!amount.ok || !dated || Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    input: {
      currency,
      fromParticipantId: values.from,
      toParticipantId: values.to,
      amountMinor: amount.minor,
      date,
      note: note || null,
    },
  };
}

/** A person's balance in the latest summary; zero for a member who has nothing recorded. */
export function balanceOf(summary: FinanceSummaryDto, participantId: string): number {
  return summary.participants.find((p) => p.participantId === participantId)?.balanceMinor ?? 0;
}

/**
 * What the two balances would be after such a payment, from the figures last read: a preview, which
 * the server's next answer replaces.
 */
export function previewOf(
  summary: FinanceSummaryDto,
  from: string,
  to: string,
  amountMinor: number,
): { from: number; to: number } {
  return {
    from: balanceOf(summary, from) + amountMinor,
    to: balanceOf(summary, to) - amountMinor,
  };
}

/**
 * Whether the amount goes beyond what is open: above the suggestion between the two, or, without
 * one, above what the payer owes or the recipient is owed. A suggestion is one way to settle, not a
 * debt between two people, so it never limits anything.
 */
export function overpayment(
  summary: FinanceSummaryDto,
  from: string,
  to: string,
  amountMinor: number,
): { suggested: number | null } | null {
  const suggested =
    summary.suggestedTransfers.find((t) => t.fromParticipantId === from && t.toParticipantId === to)
      ?.amountMinor ?? null;
  if (suggested !== null) return amountMinor > suggested ? { suggested } : null;
  const owes = Math.max(0, -balanceOf(summary, from));
  const owed = Math.max(0, balanceOf(summary, to));
  return amountMinor > Math.min(owes, owed) ? { suggested: null } : null;
}

/**
 * Recorded payments that may be this one: the same two, the same amount, dates at most a day apart.
 * The server's rule, which also covers what is not read here yet.
 */
export function similarRecorded(
  settlements: readonly SettlementDto[],
  from: string,
  to: string,
  amountMinor: number,
  date: string,
): SettlementDto[] {
  const day = dayNumber(date);
  return settlements.filter(
    (s) =>
      s.fromParticipantId === from &&
      s.toParticipantId === to &&
      s.amountMinor === amountMinor &&
      Math.abs(dayNumber(s.date) - day) <= 1,
  );
}

/** Days since 1970 of a yyyy-MM-dd date; NaN, which is near nothing, for anything else. */
function dayNumber(date: string): number {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) / 86_400_000 : NaN;
}
