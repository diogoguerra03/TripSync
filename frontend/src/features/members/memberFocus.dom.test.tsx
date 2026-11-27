import { act } from 'react';

import type { InvitationDto, MemberDto } from '@/api/collaboration';
import { focus, mount, named, unmount } from '@/test/dom';

import { MembersSection } from './MembersSection';
import type { Collaboration } from './useCollaboration';

/**
 * Where the keyboard focus goes when the row holding it disappears. The section only draws what it
 * is given, so a stand-in for `useCollaboration` is enough: no requests are made.
 */

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

afterEach(unmount);

const member = (userId: string, displayName: string, role: 'OWNER' | 'MEMBER'): MemberDto =>
  ({ userId, displayName, username: userId, role, joinedAt: '2026-01-01T00:00:00Z' }) as MemberDto;

const invitation = (status: InvitationDto['status']): InvitationDto =>
  ({
    id: 'i1',
    tripId: 't1',
    inviteeType: 'EMAIL',
    inviteeEmail: 'cy@example.test',
    inviteeUsername: null,
    role: 'MEMBER',
    status,
    createdAt: '2099-01-01T00:00:00Z',
    lastSentAt: '2099-01-01T00:00:00Z',
    expiresAt: '2099-02-01T00:00:00Z',
  }) as InvitationDto;

const owner = member('u1', 'Ana', 'OWNER');
const bo = member('u2', 'Bo', 'MEMBER');

const query = <T,>(data: T) => ({ data, isError: false, isFetching: false, refetch: jest.fn() });

function state(over: Record<string, unknown> = {}): Collaboration {
  return {
    userId: 'u1',
    members: query([owner, bo]),
    invitations: query([invitation('PENDING')]),
    filter: 'ALL',
    setFilter: jest.fn(),
    canManage: true,
    denied: false,
    checking: false,
    stillDenied: false,
    checkAgain: jest.fn(),
    removing: null,
    transferring: null,
    action: null,
    held: false,
    remove: jest.fn(),
    transfer: jest.fn(),
    resend: jest.fn(),
    revoke: jest.fn(),
    ...over,
  } as unknown as Collaboration;
}

const section = (collaboration: Collaboration) => (
  <MembersSection tripId="t1" isOwner active collaboration={collaboration} />
);

const BO = 'Member actions for Bo';
const invitationTrigger = () =>
  document.querySelector<HTMLElement>('[aria-haspopup][aria-label*="cy@example.test"]')!;
/** The focused section heading's title, or null when the focus is not on a heading. */
const focusedHeading = () =>
  document.activeElement?.getAttribute('tabindex') === '-1'
    ? (document.activeElement.querySelector('h2')?.textContent ?? null)
    : null;

it('goes to the members heading when the focused member is removed', async () => {
  const view = await mount(section(state()));
  await focus(named(BO));
  // The removal runs: the button stays and keeps the focus.
  await view.rerender(section(state({ removing: 'u2' })));
  expect(document.activeElement).toBe(named(BO));

  await view.rerender(section(state({ members: query([owner]) })));
  expect(focusedHeading()).toBe('Trip members');
});

it('goes there too when the confirmation had left the focus on the page', async () => {
  const view = await mount(section(state()));
  await focus(named(BO));
  await view.rerender(section(state({ removing: 'u2' })));
  await act(async () => (document.activeElement as HTMLElement).blur());

  await view.rerender(section(state({ members: query([owner]) })));
  expect(focusedHeading()).toBe('Trip members');
});

it('goes to the invitations heading when a revoked invitation loses its actions', async () => {
  const view = await mount(section(state()));
  await focus(invitationTrigger());
  await view.rerender(section(state({ invitations: query([invitation('REVOKED')]) })));
  expect(focusedHeading()).toBe('Invitations');
});

it('leaves the focus alone when it was elsewhere', async () => {
  const view = await mount(
    <>
      <button type="button" aria-label="Elsewhere">
        Elsewhere
      </button>
      {section(state())}
    </>,
  );
  await focus(named('Elsewhere'));
  await view.rerender(
    <>
      <button type="button" aria-label="Elsewhere">
        Elsewhere
      </button>
      {section(state({ members: query([owner]), invitations: query([]) }))}
    </>,
  );
  expect(document.activeElement).toBe(named('Elsewhere'));
});

it('does not move on a refresh that keeps the row', async () => {
  const view = await mount(section(state()));
  await focus(named(BO));
  await view.rerender(section(state({ members: query([owner, { ...bo }]) })));
  expect(document.activeElement).toBe(named(BO));
});
