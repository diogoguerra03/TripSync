/**
 * Test support: the trip, member and invitation actions live in overflow menus. These open the
 * right one, by the action's own spoken name, and choose it as a user would.
 */
import { act, fireEvent, screen, within } from '@testing-library/react-native';

import { DISMISS_FALLBACK_MS } from '@/components/menu/AnchoredOverlay';

const TRIGGERS: [RegExp, (target: string) => string][] = [
  [/^(?:Edit trip|Delete trip|Leave trip)$/, () => 'Trip actions'],
  [/^Remove (.+) from the trip$/, (name) => `Member actions for ${name}`],
  [/^Transfer ownership to (.+)$/, (name) => `Member actions for ${name}`],
  [/^Resend invitation to (.+)$/, (invitee) => `Invitation actions for ${invitee}`],
  [/^Revoke invitation for (.+)$/, (invitee) => `Invitation actions for ${invitee}`],
];

/** The overflow button an action is behind, or null when `action` is not a menu action. */
export function triggerNameFor(action: string): string | null {
  for (const [pattern, trigger] of TRIGGERS) {
    const match = pattern.exec(action);
    if (match) return trigger(match[1] ?? '');
  }
  return null;
}

/** The overflow button of an action: what is disabled, or absent, when the action is. */
export const actionTrigger = (action: string) =>
  screen.getByRole('button', { name: triggerNameFor(action) as string });

export const queryActionTrigger = (action: string) =>
  screen.queryByRole('button', { name: triggerNameFor(action) as string });

const item = (action: string) =>
  within(screen.getByTestId('menu-modal')).queryByRole('menuitem' as never, { name: action });

export async function openActionMenu(action: string) {
  await fireEvent.press(actionTrigger(action));
}

/** Whether the menu of this action offers it. Opens the menu and closes it again. */
export async function offersAction(action: string): Promise<boolean> {
  const trigger = queryActionTrigger(action);
  if (!trigger || trigger.props.accessibilityState?.disabled) return false;
  await fireEvent.press(trigger);
  const offered = item(action) !== null;
  await fireEvent(screen.getByTestId('menu-modal'), 'requestClose');
  return offered;
}

/**
 * On iOS what opens a dialog or a screen runs once the menu's Modal is gone (or after this long).
 * These suites use `renderRouter`, which fakes the timers.
 */
const menuGone = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(DISMISS_FALLBACK_MS);
  });

/** Opens the action's menu and chooses it. */
export async function chooseAction(action: string) {
  await openActionMenu(action);
  const option = item(action);
  if (!option) throw new Error(`The menu does not offer "${action}".`);
  await fireEvent.press(option);
  // Resend needs no dialog: it runs at once and the menu is already gone.
  if (!action.startsWith('Resend')) await menuGone();
}
