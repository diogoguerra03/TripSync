import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import type { InvitationDto, InvitationFilter, MemberDto } from '@/api/collaboration';
import { isTripUnavailable } from '@/api/describeError';
import { useAlert, useToast } from '@/components/feedback';
import { useAuth } from '@/features/auth/AuthProvider';
import { readForWarning, removeWarning } from '@/features/expenses/warnings';

import { formatInviteeIdentity } from './inviteeIdentity';
import { memberKeys } from './memberKeys';
import { memberName } from './memberName';
import {
  describeRemoveError,
  describeTransferError,
  describeWriteError,
  INVITE_RESEND_RECORDED_MESSAGE,
  isForbidden,
  MEMBER_REMOVED_MESSAGE,
  OWNERSHIP_TRANSFERRED_MESSAGE,
  PERMISSION_CHANGED_MESSAGE,
  PERMISSION_CHANGED_TITLE,
  REMOVE_CANCEL_LABEL,
  REMOVE_CONFIRM_LABEL,
  REMOVE_CONFIRM_TITLE,
  REMOVE_FAILED_TITLE,
  REMOVE_NOT_CONFIRMED_TITLE,
  REMOVE_UNCERTAIN_MESSAGE,
  removeConfirmDescription,
  RESEND_FAILED_TITLE,
  RESEND_NOT_CONFIRMED_TITLE,
  REVOKE_CANCEL_LABEL,
  REVOKE_CONFIRM_LABEL,
  REVOKE_CONFIRM_TITLE,
  REVOKE_FAILED_TITLE,
  REVOKE_NOT_CONFIRMED_TITLE,
  revokeConfirmDescription,
  REVOKED_MESSAGE,
  TRANSFER_CANCEL_LABEL,
  TRANSFER_CONFIRM_TITLE,
  TRANSFER_FAILED_TITLE,
  TRANSFER_LABEL,
  TRANSFER_NOT_CONFIRMED_TITLE,
  TRANSFER_STILL_OWNER_MESSAGE,
  TRANSFER_UNKNOWN_MESSAGE,
  transferConfirmDescription,
} from './messages';
import { useInvitationActions, type ActionKind, type ActionOutcome } from './useInvitationWrites';
import { useInvitations, useMembers } from './useMembers';
import { useRemoveMember } from './useRemoveMember';
import { useTransferOwnership } from './useTransferOwnership';

type Options = {
  /** What the trip says about the signed-in user; null while the trip is not known. */
  isOwner: boolean | null;
  /** The Members section is the one being looked at: only then is the server asked. */
  active: boolean;
  /** The trip itself is busy (being deleted or left): nothing here may start. */
  disabled: boolean;
  /** Set while the page is preparing a confirmation of its own, and by this hook for its own. */
  confirming?: { current: boolean };
};

/**
 * The members and invitations of a trip: reads, writes and what they are busy with. Owned by the
 * trip's page, not by the section that draws it, so that switching sections loses no lock, no
 * answer and no cleanup, and the page can hold back its own owner actions during a transfer. The
 * owner controls are cosmetic: every request is authorized by the server, and a 403 here (the role
 * changed while the page was open) hides them at once and reads the trip again.
 */
export function useCollaboration(
  tripId: string,
  { isOwner, active, disabled, confirming }: Options,
) {
  const userId = useAuth().user?.id ?? null;
  const toast = useToast();
  const { confirm } = useAlert();
  const [filter, setFilter] = useState<InvitationFilter>('PENDING');
  const queryClient = useQueryClient();
  // The server refused an owner-only request with a 403 (a write, or the list below). Only a 403
  // counts (never a network error, timeout or 5xx). It is scoped to this user and trip. While it
  // holds, the owner controls are hidden and the list is not requested again (no automatic
  // retries, no refetch on focus, no repeated 403s or toasts). The server stays the authority.
  // Recovery rules, the only ways the denial is lifted:
  //  1. "Check again" (manual): clears the denial and asks for the list exactly once. A success
  //     shows the controls again; another 403 sets the denial again with an inline "still no
  //     access" note (and no second toast); a network error, timeout or 5xx is not a denial and
  //     shows the usual load error with Retry.
  //  2. Role transition: the trip is seen to leave OWNER and then be OWNER again (effect below).
  //     A trip read that merely keeps saying OWNER (e.g. the read triggered by the 403 itself)
  //     never lifts it.
  //  3. Remount (the page is opened again): the state starts empty.
  const [denial, setDenial] = useState<string | null>(null);
  // A manual re-check is in flight / was refused again (both scoped like the denial).
  const [rechecking, setRechecking] = useState<string | null>(null);
  const [stillDenied, setStillDenied] = useState<string | null>(null);
  const scope = `${userId}:${tripId}`;
  const denied = denial === scope;
  const checking = rechecking === scope;
  const members = useMembers(tripId, { enabled: active });
  const handover = useTransferOwnership(tripId);
  // Never asked for by anyone who is not the owner (nor once the server has refused it). The
  // list's own 403 is reported by the query itself (`onDenied`), once per request.
  const invitations = useInvitations(tripId, filter, {
    enabled: active && isOwner === true && !denied,
    onDenied: () => {
      setDenial(scope);
      // While this account is handing the trip over, a refusal is expected, and the transfer
      // reports what happened: no second message.
      if (handover.isRunning()) return;
      if (checking) {
        // The user asked: the answer is shown inline, not as another toast.
        setStillDenied(scope);
        return;
      }
      toast.info(PERMISSION_CHANGED_TITLE, {
        description: PERMISSION_CHANGED_MESSAGE,
        id: `invite-denied:${tripId}`,
      });
    },
  });
  const canManage = isOwner === true && !denied && !checking;

  // The manual re-check is over once its one request has an answer (success or any error), or
  // when the role is no longer OWNER (nothing will be asked then). Adjusted while rendering.
  if (checking && (invitations.status !== 'pending' || isOwner === false)) setRechecking(null);

  function checkAgain() {
    if (checking || !isOwner) return;
    setStillDenied(null);
    setRechecking(scope);
    // Forget the cached refusal first (the query is still disabled, so this requests nothing),
    // then lifting the denial enables the query: that is the single request.
    void queryClient.resetQueries({ queryKey: memberKeys.allInvitations(userId, tripId) });
    setDenial(null);
  }
  const sawNotOwner = useRef(false);
  const actions = useInvitationActions(tripId);
  const removal = useRemoveMember(tripId);
  // One confirmation, and one membership write, at a time (removal or transfer). The page shares
  // it with leaving and deleting: while one is being prepared, no other is started.
  const own = useRef(false);
  const confirmingMember = confirming ?? own;
  const looking = useRef({ active, userId });
  useEffect(() => {
    looking.current = { active, userId };
    return () => {
      looking.current = { active: false, userId };
    };
  }, [active, userId]);
  const memberBusy = removal.removing !== null || handover.transferring !== null;
  // While ownership is on its way, no other owner action starts: it could only be refused.
  const held = disabled || handover.transferring !== null;

  const membersGone = isTripUnavailable(members.error);
  useEffect(() => {
    if (!membersGone || !active) return;
    try {
      toast.info('Trip no longer accessible', {
        description: 'This trip is no longer accessible to you.',
        id: `trip-gone:${tripId}`,
      });
    } catch {
      // A toast is a courtesy.
    }
  }, [membersGone, active, toast, tripId]);

  // Role-transition recovery (rule 2 above): after a denial, the trip (which carries the role) is
  // read again. Once it has shown a role other than OWNER and then OWNER again, the denial is
  // lifted and the list is asked for once more (a trip that keeps saying OWNER while the server
  // refuses never loops: the trip is read again by the refusal itself, and the role never changed).
  useEffect(() => {
    if (!denied) {
      sawNotOwner.current = false;
      return;
    }
    // Not knowing the role (the trip is not loaded) is not a change of it.
    if (isOwner === null) return;
    if (!isOwner) {
      sawNotOwner.current = true;
      return;
    }
    if (!sawNotOwner.current) return;
    sawNotOwner.current = false;
    setDenial(null);
    setStillDenied(null);
    // Forget the refusal (its error is still cached), then ask again.
    void queryClient.resetQueries({ queryKey: memberKeys.allInvitations(userId, tripId) });
  }, [denied, isOwner, queryClient, userId, tripId]);

  // The invitation lists are the owner's: once the trip says this account is not (a transfer,
  // here or elsewhere) they are forgotten, so owning it again never starts from old ones. Done
  // after rendering as a non-owner, when nothing on screen can ask for them again, and whichever
  // section is looked at.
  useEffect(() => {
    if (isOwner !== false) return;
    queryClient.removeQueries({ queryKey: memberKeys.allInvitations(userId, tripId) });
  }, [isOwner, queryClient, userId, tripId]);

  function report(kind: ActionKind, outcome: ActionOutcome) {
    const id = `invite-action:${tripId}`;
    switch (outcome.kind) {
      case 'done':
        toast.success(kind === 'revoke' ? REVOKED_MESSAGE : INVITE_RESEND_RECORDED_MESSAGE, { id });
        return;
      case 'uncertain':
        toast.warning(kind === 'revoke' ? REVOKE_NOT_CONFIRMED_TITLE : RESEND_NOT_CONFIRMED_TITLE, {
          description: describeWriteError(outcome.error, kind),
          id,
        });
        return;
      case 'failed':
        if (isForbidden(outcome.error)) {
          setDenial(scope);
          toast.info(PERMISSION_CHANGED_TITLE, { description: PERMISSION_CHANGED_MESSAGE, id });
          return;
        }
        toast.error(kind === 'revoke' ? REVOKE_FAILED_TITLE : RESEND_FAILED_TITLE, {
          description: describeWriteError(outcome.error, kind),
          id,
        });
        return;
      case 'ignored':
        return;
    }
  }

  async function revoke(invitation: InvitationDto) {
    if (held) return;
    const confirmed = await confirm({
      variant: 'danger',
      title: REVOKE_CONFIRM_TITLE,
      description: revokeConfirmDescription(formatInviteeIdentity(invitation)),
      confirmLabel: REVOKE_CONFIRM_LABEL,
      cancelLabel: REVOKE_CANCEL_LABEL,
      defaultFocus: 'cancel',
    });
    if (!confirmed) return;
    report('revoke', await actions.revoke(invitation.id));
  }

  async function resend(invitation: InvitationDto) {
    if (held) return;
    report('resend', await actions.resend(invitation.id));
  }

  async function remove(member: MemberDto) {
    if (confirmingMember.current || memberBusy || disabled) return;
    confirmingMember.current = true;
    let confirmed = false;
    try {
      // What the confirmation says about their money. A read that fails never stops a removal.
      const asker = userId;
      const checking = `member-balance:${tripId}`;
      const money = await readForWarning(asker, tripId, () =>
        toast.info('Checking balances...', { id: checking }),
      );
      toast.dismiss(checking);
      // The members are not being looked at any more, or by somebody else: nothing is asked.
      if (!looking.current.active || looking.current.userId !== asker) return;
      const name = memberName(member);
      confirmed = await confirm({
        variant: 'danger',
        title: REMOVE_CONFIRM_TITLE,
        description: [removeConfirmDescription(name), removeWarning(money, member.userId, name)]
          .filter(Boolean)
          .join(' '),
        confirmLabel: REMOVE_CONFIRM_LABEL,
        cancelLabel: REMOVE_CANCEL_LABEL,
        defaultFocus: 'cancel',
      });
    } finally {
      confirmingMember.current = false;
    }
    if (!confirmed) return;
    const outcome = await removal.remove(member.userId);
    const id = `member-remove:${tripId}`;
    switch (outcome.kind) {
      case 'removed':
        toast.success(MEMBER_REMOVED_MESSAGE, { id });
        return;
      case 'uncertain':
        toast.warning(REMOVE_NOT_CONFIRMED_TITLE, { description: REMOVE_UNCERTAIN_MESSAGE, id });
        return;
      case 'failed':
        if (isForbidden(outcome.error)) setDenial(scope);
        toast.error(REMOVE_FAILED_TITLE, {
          description: describeRemoveError(outcome.error),
          id,
        });
        return;
      case 'ignored':
        return;
    }
  }

  async function transfer(member: MemberDto) {
    if (confirmingMember.current || memberBusy || disabled) return;
    confirmingMember.current = true;
    let confirmed = false;
    try {
      confirmed = await confirm({
        variant: 'danger',
        title: TRANSFER_CONFIRM_TITLE,
        description: transferConfirmDescription(memberName(member)),
        confirmLabel: TRANSFER_LABEL,
        cancelLabel: TRANSFER_CANCEL_LABEL,
        defaultFocus: 'cancel',
      });
    } finally {
      confirmingMember.current = false;
    }
    if (!confirmed) return;
    const outcome = await handover.transfer(member.userId);
    const id = `ownership-transfer:${tripId}`;
    switch (outcome.kind) {
      case 'transferred':
        toast.success(OWNERSHIP_TRANSFERRED_MESSAGE, { id });
        return;
      case 'uncertain':
        toast.warning(TRANSFER_NOT_CONFIRMED_TITLE, {
          description: outcome.stillOwner ? TRANSFER_STILL_OWNER_MESSAGE : TRANSFER_UNKNOWN_MESSAGE,
          id,
        });
        return;
      case 'failed':
        if (isForbidden(outcome.error)) setDenial(scope);
        toast.error(TRANSFER_FAILED_TITLE, {
          description: describeTransferError(outcome.error),
          id,
        });
        return;
      case 'ignored':
        return;
    }
  }

  return {
    userId,
    members,
    invitations,
    filter,
    setFilter,
    /** May manage members and invite, as far as this screen knows. */
    canManage,
    /** The invitation list is refused (or being asked for again). */
    denied: denied || checking,
    checking,
    stillDenied: stillDenied === scope,
    checkAgain,
    removing: removal.removing,
    transferring: handover.transferring,
    /** The revoke or resend under way. */
    action: actions.busy,
    /** Nothing may start: the trip is busy or ownership is on its way. */
    held,
    remove: (member: MemberDto) => void remove(member),
    transfer: (member: MemberDto) => void transfer(member),
    resend: (invitation: InvitationDto) => void resend(invitation),
    revoke: (invitation: InvitationDto) => void revoke(invitation),
  };
}

export type Collaboration = ReturnType<typeof useCollaboration>;
