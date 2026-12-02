import { ApiError } from '@/api/client';
import { describeError } from '@/api/describeError';

const BY_CODE: Record<string, string> = {
  checklist_not_found: 'That checklist was deleted by someone else.',
  checklist_item_not_found: 'That item was deleted by someone else.',
  checklist_changed: 'Someone else changed this checklist. Check it, then try again.',
  checklist_item_changed: 'Someone else changed this item. Check it, then try again.',
  checklists_changed: 'The checklists changed meanwhile. Check the order, then try again.',
  checklist_items_changed: 'The items changed meanwhile. Check the order, then try again.',
  assignee_not_member: 'That person is no longer on this trip. Choose someone else.',
  checklist_limit_reached: 'This trip has reached its limit of checklists.',
  checklist_item_limit_reached: 'The limit of checklist items has been reached.',
};

/** Why something was refused: nothing was written. */
export function describeChecklistError(error: unknown): string {
  if (error instanceof ApiError && error.kind === 'http') {
    const known = error.code ? BY_CODE[error.code] : undefined;
    if (known) return known;
    if (error.status === 403) return 'Only the trip owner or its creator can delete a checklist.';
    const field = error.fieldErrors[0];
    if (error.status === 400 && field) {
      return `${field.field.endsWith('title') ? 'The title' : 'A value'} ${field.message}.`;
    }
  }
  return describeError(error);
}

export const LIST_CREATE_UNCERTAIN =
  "We couldn't confirm the checklist was created. Check your checklists before creating it again.";
export const ITEM_ADD_UNCERTAIN =
  "We couldn't confirm the item was added. Check the list before adding it again.";
export const SAVE_UNCERTAIN = "We couldn't confirm your changes were saved. They are still here.";
export const TOGGLE_UNCERTAIN =
  "We couldn't confirm that change. The item shows what could be read.";
export const ORDER_UNCERTAIN = "We couldn't confirm the new order. Check it before moving again.";
export const DELETE_UNCERTAIN = "We couldn't confirm the deletion. Check before trying again.";
