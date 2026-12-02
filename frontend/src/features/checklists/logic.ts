import {
  MAX_CHECKLISTS,
  MAX_ITEMS_PER_CHECKLIST,
  MAX_ITEMS_PER_TRIP,
  type ChecklistDto,
  type ChecklistItemDto,
} from '@/api/checklists';
import {
  codePointLength,
  isAllowedLine,
  NOT_ALLOWED_MESSAGE,
  normalizeLine,
} from '@/features/trips/validation';

export type Progress = { done: number; total: number };

/** Of all the items given, whatever is hidden on screen. */
export function progressOf(items: ChecklistItemDto[]): Progress {
  return { done: items.filter((i) => i.completed).length, total: items.length };
}

export const overallProgress = (lists: ChecklistDto[]) =>
  progressOf(lists.flatMap((list) => list.items));

export const progressLabel = ({ done, total }: Progress) =>
  total === 0 ? 'No items yet' : done === total ? `All ${total} done` : `${done} of ${total} done`;

/**
 * All the ids, with `id` swapped with its neighbour among the *visible* ones. Hidden items keep
 * their places. Null when there is nowhere to go.
 */
export function moveWithin(
  allIds: string[],
  visibleIds: string[],
  id: string,
  step: -1 | 1,
): string[] | null {
  const at = visibleIds.indexOf(id);
  const neighbour = visibleIds[at + step];
  if (at < 0 || neighbour === undefined) return null;
  return allIds.map((other) => (other === id ? neighbour : other === neighbour ? id : other));
}

/** What is wrong with a title as typed, or null. */
export function titleProblem(raw: string, max: number): string | null {
  const text = normalizeLine(raw);
  if (!text) return 'Enter a title.';
  if (codePointLength(text) > max) return `Use at most ${max} characters.`;
  return isAllowedLine(text) ? null : NOT_ALLOWED_MESSAGE;
}

/** Why a checklist with this many first items cannot be added right now, or null. */
export function newListLimit(lists: ChecklistDto[], items: number): string | null {
  if (lists.length >= MAX_CHECKLISTS) {
    return `A trip can have ${MAX_CHECKLISTS} checklists. Delete one to add another.`;
  }
  if (overallProgress(lists).total + items > MAX_ITEMS_PER_TRIP) {
    return `A trip can have ${MAX_ITEMS_PER_TRIP} items across its checklists. There is not room for these.`;
  }
  return null;
}

/** Why no item can be added to this checklist right now, or null. */
export function newItemLimit(list: ChecklistDto, tripTotal: number): string | null {
  if (list.items.length >= MAX_ITEMS_PER_CHECKLIST) {
    return `This checklist is full (${MAX_ITEMS_PER_CHECKLIST} items).`;
  }
  if (tripTotal >= MAX_ITEMS_PER_TRIP) {
    return `This trip has reached ${MAX_ITEMS_PER_TRIP} checklist items.`;
  }
  return null;
}
