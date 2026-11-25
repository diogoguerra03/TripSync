import type { InvitationDto } from '@/api/collaboration';

import { formatInviteeIdentity, UNNAMED_INVITEE_LABEL } from './inviteeIdentity';

const base = {
  id: 'i1',
  tripId: 't1',
  status: 'PENDING',
  createdAt: '2026-11-20T10:00:00Z',
  lastSentAt: '2026-11-20T10:00:00Z',
  expiresAt: '2099-01-01T00:00:00Z',
} as const;
const byUser = (inviteeUsername: string | null): InvitationDto => ({
  ...base,
  inviteeType: 'USER',
  inviteeEmail: null,
  inviteeUsername,
});

describe('formatInviteeIdentity', () => {
  it('an email invitation shows its email as it is', () => {
    expect(
      formatInviteeIdentity({
        ...base,
        inviteeType: 'EMAIL',
        inviteeEmail: 'person@example.com',
        inviteeUsername: null,
      }),
    ).toBe('person@example.com');
  });

  it('a user invitation shows @username', () => {
    expect(formatInviteeIdentity(byUser('name.of_1'))).toBe('@name.of_1');
  });

  it.each([null, '', '   '])('a user without a username (%j) gets the neutral label', (name) => {
    expect(formatInviteeIdentity(byUser(name))).toBe(UNNAMED_INVITEE_LABEL);
    expect(UNNAMED_INVITEE_LABEL).toBe('TripSync user');
  });
});
