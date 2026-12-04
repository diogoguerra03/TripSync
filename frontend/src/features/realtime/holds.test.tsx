/**
 * The writes that do not run through the sections' mutation keys hold remote changes back for as
 * long as they run, and always let go again.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { ApiError } from '@/api/client';
import * as collaboration from '@/api/collaboration';
import * as covers from '@/api/covers';
import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import * as trips from '@/api/trips';
import { useCoverWrites } from '@/features/covers/useCoverWrites';
import { useCreateInvitation, useInvitationActions } from '@/features/members/useInvitationWrites';
import { useRemoveMember } from '@/features/members/useRemoveMember';
import { useTransferOwnership } from '@/features/members/useTransferOwnership';
import { useUpdateTrip } from '@/features/trips/useUpdateTrip';

import { isHeld } from './localWrites';
import type { Area } from './protocol';

jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'user-1' } }),
}));
jest.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: jest.fn(), refreshSession: jest.fn(), signOut: jest.fn() } },
}));
jest.mock('@/api/collaboration', () => ({
  removeMember: jest.fn(),
  transferOwnership: jest.fn(),
  createInvitation: jest.fn(),
  revokeInvitation: jest.fn(),
  resendInvitation: jest.fn(),
  listInvitations: jest.fn(),
}));
jest.mock('@/api/trips', () => ({ updateTrip: jest.fn(), getTrip: jest.fn() }));
jest.mock('@/api/covers', () => ({ selectCover: jest.fn(), removeCover: jest.fn() }));

const client = createQueryClient({ retryDelay: 0 });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
afterAll(() => clearQueryClient(client));
beforeEach(() => {
  jest.resetAllMocks();
  // Every read after an uncertain write fails too.
  (trips.getTrip as jest.Mock).mockRejectedValue(new ApiError('network', 0, 'x'));
});

const held = (area: Area) => isHeld(client, 'user-1', 't1', area);

type Case = [string, jest.Mock, Area[], () => Promise<() => Promise<unknown>>];

const hook = async <T,>(use: () => T) => (await renderHook(use, { wrapper })).result;

const cases: () => Case[] = () => [
  [
    'removing a member',
    collaboration.removeMember as jest.Mock,
    ['trip', 'members'],
    async () => {
      const result = await hook(() => useRemoveMember('t1'));
      return () => result.current.remove('m1');
    },
  ],
  [
    'transferring ownership',
    collaboration.transferOwnership as jest.Mock,
    ['trip', 'members'],
    async () => {
      const result = await hook(() => useTransferOwnership('t1'));
      return () => result.current.transfer('m1');
    },
  ],
  [
    'inviting',
    collaboration.createInvitation as jest.Mock,
    ['members'],
    async () => {
      const result = await hook(() => useCreateInvitation('t1'));
      return () => result.current.create({ email: 'a@example.com' } as never);
    },
  ],
  [
    'checking an invitation',
    collaboration.listInvitations as jest.Mock,
    ['members'],
    async () => {
      const result = await hook(() => useCreateInvitation('t1'));
      return () =>
        result.current.reconcile({ inviteeType: 'EMAIL', email: 'a@example.com' } as never);
    },
  ],
  [
    'revoking an invitation',
    collaboration.revokeInvitation as jest.Mock,
    ['members'],
    async () => {
      const result = await hook(() => useInvitationActions('t1'));
      return () => result.current.revoke('i1');
    },
  ],
  [
    'saving the trip',
    trips.updateTrip as jest.Mock,
    ['trip'],
    async () => {
      const result = await hook(() => useUpdateTrip('t1'));
      return () => result.current.mutateAsync({ name: 'x' } as never).catch(() => 'refused');
    },
  ],
  [
    'removing the cover',
    covers.removeCover as jest.Mock,
    ['trip'],
    async () => {
      const result = await hook(() => useCoverWrites('t1'));
      return () => result.current.send(null);
    },
  ],
];

describe.each(cases().map(([name], index) => [name, index] as const))('%s', (_name, index) => {
  it.each([
    ['is accepted', null],
    ['is refused', new ApiError('http', 409, 'x')],
    ['gets no answer', new ApiError('network', 0, 'x')],
  ])('holds its areas until it %s', async (_how, error) => {
    const [, api, areas, arrange] = cases()[index];
    let settle!: () => void;
    api.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          settle = () => (error ? reject(error) : resolve([]));
        }),
    );
    const start = await arrange();
    let running!: Promise<unknown>;
    await act(async () => {
      running = start();
    });
    areas.forEach((area) => expect([area, held(area)]).toEqual([area, true]));
    expect(held('itinerary')).toBe(false);
    await act(async () => {
      settle();
      await running.catch(() => undefined);
    });
    areas.forEach((area) => expect([area, held(area)]).toEqual([area, false]));
  });
});
