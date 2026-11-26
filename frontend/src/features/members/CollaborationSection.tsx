import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { InvitationDto, InvitationFilter, MemberDto } from '@/api/collaboration';
import { isTripUnavailable } from '@/api/describeError';
import { Badge } from '@/components/Badge';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { formatInstant } from '@/features/trips/format';
import { colors, MIN_TOUCH, radii, spacing, useLayout } from '@/theme';

import { inviteHref } from './hrefs';
import { formatInviteeIdentity } from './inviteeIdentity';
import {
  CHECK_AGAIN_ACCESSIBILITY_LABEL,
  CHECK_AGAIN_LABEL,
  describeInvitationError,
  describeRemoveError,
  MEMBER_REMOVED_MESSAGE,
  REMOVE_CANCEL_LABEL,
  REMOVE_CONFIRM_LABEL,
  REMOVE_CONFIRM_TITLE,
  REMOVE_FAILED_TITLE,
  REMOVE_NOT_CONFIRMED_TITLE,
  REMOVE_UNCERTAIN_MESSAGE,
  removeConfirmDescription,
  removeMemberLabel,
  describeWriteError,
  INVITE_RESEND_RECORDED_MESSAGE,
  isForbidden,
  PERMISSION_CHANGED_MESSAGE,
  PERMISSION_CHANGED_TITLE,
  RESEND_FAILED_TITLE,
  RESEND_NOT_CONFIRMED_TITLE,
  resendHint,
  resendLabel,
  REVOKE_CANCEL_LABEL,
  REVOKE_CONFIRM_LABEL,
  REVOKE_CONFIRM_TITLE,
  REVOKE_FAILED_TITLE,
  REVOKE_NOT_CONFIRMED_TITLE,
  revokeConfirmDescription,
  revokeHint,
  revokeLabel,
  REVOKED_MESSAGE,
  STILL_NO_ACCESS_MESSAGE,
  describeTransferError,
  OWNERSHIP_TRANSFERRED_MESSAGE,
  TRANSFER_CANCEL_LABEL,
  TRANSFER_CONFIRM_TITLE,
  TRANSFER_FAILED_TITLE,
  TRANSFER_LABEL,
  TRANSFER_NOT_CONFIRMED_TITLE,
  TRANSFER_STILL_OWNER_MESSAGE,
  TRANSFER_UNKNOWN_MESSAGE,
  transferConfirmDescription,
  transferOwnershipLabel,
} from './messages';
import { INVITATION_STATUS_LABEL } from './invitationStatus';
import { memberKeys } from './memberKeys';
import { useInvitationActions, type ActionKind, type ActionOutcome } from './useInvitationWrites';
import { useInvitations, useMembers } from './useMembers';
import { useRemoveMember } from './useRemoveMember';
import { useTransferOwnership } from './useTransferOwnership';

type Props = {
  tripId: string;
  /** What the trip says about the signed-in user (cosmetic: the server decides every request). */
  isOwner: boolean;
  /** Only the screen being looked at asks the server (like the trip itself). */
  focused: boolean;
  /** Something else on the page is busy (a delete): nothing here may start. */
  disabled?: boolean;
  /** Whether an ownership transfer is running: the page holds back its own owner actions then. */
  onTransferring?: (running: boolean) => void;
};

/**
 * Members of the trip and, for its owner, the invitations. The owner controls are cosmetic: every
 * request is authorized by the server, and a 403 here (the role changed while the page was open)
 * hides them at once and reads the trip again.
 */
export function CollaborationSection({
  tripId,
  isOwner,
  focused,
  disabled = false,
  onTransferring,
}: Props) {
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
  const members = useMembers(tripId, { enabled: focused });
  const handover = useTransferOwnership(tripId);
  // Never asked for by anyone who is not the owner (nor once the server has refused it). The
  // list's own 403 is reported by the query itself (`onDenied`), once per request.
  const invitations = useInvitations(tripId, filter, {
    enabled: focused && isOwner && !denied,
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
  const owner = isOwner && !denied && !checking;

  // The manual re-check is over once its one request has an answer (success or any error), or
  // when the role is no longer OWNER (nothing will be asked then). Adjusted while rendering.
  if (checking && (invitations.status !== 'pending' || !isOwner)) setRechecking(null);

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
  // One confirmation, and one membership write, at a time (removal or transfer).
  const confirmingMember = useRef(false);
  const memberBusy = removal.removing !== null || handover.transferring !== null;
  const transferring = handover.transferring !== null;
  useEffect(() => {
    onTransferring?.(transferring);
  }, [transferring, onTransferring]);
  // While ownership is on its way, no other owner action starts: it could only be refused.
  const held = disabled || transferring;

  const membersGone = isTripUnavailable(members.error);
  useEffect(() => {
    if (!membersGone || !focused) return;
    try {
      toast.info('Trip no longer accessible', {
        description: 'This trip is no longer accessible to you.',
        id: `trip-gone:${tripId}`,
      });
    } catch {
      // A toast is a courtesy.
    }
  }, [membersGone, focused, toast, tripId]);

  // Role-transition recovery (rule 2 above): after a denial, the trip (which carries the role) is
  // read again. Once it has shown a role other than OWNER and then OWNER again, the denial is
  // lifted and the list is asked for once more (a trip that keeps saying OWNER while the server
  // refuses never loops: the trip is read again by the refusal itself, and the role never changed).
  useEffect(() => {
    if (!denied) {
      sawNotOwner.current = false;
      return;
    }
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
  // after rendering as a non-owner, when nothing on screen can ask for them again.
  useEffect(() => {
    if (isOwner) return;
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

  async function onRevoke(invitation: InvitationDto) {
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

  async function onRemove(member: MemberDto) {
    if (confirmingMember.current || memberBusy) return;
    confirmingMember.current = true;
    let confirmed = false;
    try {
      confirmed = await confirm({
        variant: 'danger',
        title: REMOVE_CONFIRM_TITLE,
        description: removeConfirmDescription(memberName(member)),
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

  async function onTransfer(member: MemberDto) {
    if (confirmingMember.current || memberBusy) return;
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

  async function onResend(invitation: InvitationDto) {
    report('resend', await actions.resend(invitation.id));
  }

  return (
    <Card style={styles.panel} accessibilityLabel="Members and invitations">
      <MembersPanel
        members={members}
        userId={userId}
        isOwner={owner}
        disabled={held}
        onInvite={() => router.push(inviteHref(tripId))}
        removing={removal.removing}
        onRemove={(m) => void onRemove(m)}
        transferring={handover.transferring}
        onTransfer={(m) => void onTransfer(m)}
      />
      {isOwner ? (
        <>
          <View style={styles.divider} />
          <InvitationsPanel
            query={invitations}
            filter={filter}
            onFilter={setFilter}
            denied={denied || checking}
            checking={checking}
            stillDenied={stillDenied === scope}
            onCheckAgain={checkAgain}
            busy={actions.busy}
            disabled={held}
            onResend={(i) => void onResend(i)}
            onRevoke={(i) => void onRevoke(i)}
          />
        </>
      ) : null}
    </Card>
  );
}

type MembersQuery = ReturnType<typeof useMembers>;

function MembersPanel({
  members,
  userId,
  isOwner,
  disabled,
  onInvite,
  removing,
  onRemove,
  transferring,
  onTransfer,
}: {
  members: MembersQuery;
  userId: string | null;
  isOwner: boolean;
  disabled: boolean;
  onInvite: () => void;
  removing: string | null;
  onRemove: (member: MemberDto) => void;
  transferring: string | null;
  onTransfer: (member: MemberDto) => void;
}) {
  const { isWide } = useLayout();
  const items = members.data;
  let body;
  if (items) {
    body = (
      <>
        {members.isError && !members.isFetching ? (
          <View style={styles.stack}>
            <Banner tone="error" message="Showing saved members. We couldn't refresh them." />
            <Button label="Retry" variant="secondary" onPress={() => void members.refetch()} />
          </View>
        ) : null}
        <View style={styles.list} accessibilityRole="list">
          {items.map((m) => (
            <MemberRow
              key={m.userId}
              member={m}
              you={m.userId === userId}
              // Cosmetic, as every owner control: the server decides. Never beside the owner.
              manageable={isOwner && m.role === 'MEMBER' && m.userId !== userId}
              removing={removing === m.userId}
              transferring={transferring === m.userId}
              disabled={disabled || removing !== null || transferring !== null}
              onRemove={() => onRemove(m)}
              onTransfer={() => onTransfer(m)}
            />
          ))}
        </View>
        {items.length <= 1 ? (
          <Text color="muted">
            {isOwner
              ? "It's just you so far. Invite someone to plan this trip together."
              : "You're the only one here for now."}
          </Text>
        ) : null}
      </>
    );
  } else if (members.isError) {
    body = (
      <EmptyState
        title="Could not load members"
        description="Check your connection and try again."
        action={<Button label="Retry" variant="secondary" onPress={() => void members.refetch()} />}
      />
    );
  } else {
    body = <EmptyState loading title="Loading members" />;
  }

  return (
    <View style={styles.section}>
      <View style={[styles.header, isWide && styles.headerWide]}>
        <View style={styles.headerText}>
          <Text variant="heading" accessibilityRole="header" aria-level={2}>
            Members
          </Text>
          {items ? (
            <Text color="muted">{`${items.length} ${items.length === 1 ? 'member' : 'members'}`}</Text>
          ) : null}
        </View>
        {isOwner ? (
          <View style={isWide ? styles.headerAction : styles.fullWidth}>
            <Button
              label="Invite"
              onPress={onInvite}
              disabled={disabled}
              accessibilityHint="Opens a form to invite someone by email or username"
            />
          </View>
        ) : null}
      </View>
      {body}
    </View>
  );
}

const memberName = (member: MemberDto) => member.displayName.trim() || 'Unnamed member';

function MemberRow({
  member,
  you,
  manageable,
  removing,
  transferring,
  disabled,
  onRemove,
  onTransfer,
}: {
  member: MemberDto;
  you: boolean;
  manageable: boolean;
  removing: boolean;
  transferring: boolean;
  disabled: boolean;
  onRemove: () => void;
  onTransfer: () => void;
}) {
  const name = memberName(member);
  return (
    // A row with buttons is boxed, so they are plainly that member's and nobody else's.
    <View style={[styles.member, manageable && styles.manageable]} accessibilityRole="listitem">
      <View style={styles.row}>
        <View style={styles.rowText}>
          <Text variant="label" numberOfLines={1}>
            {name}
          </Text>
          {you ? (
            <Text variant="caption" color="muted">
              You
            </Text>
          ) : null}
        </View>
        <Badge
          label={member.role === 'OWNER' ? 'Owner' : 'Member'}
          tone={member.role === 'OWNER' ? 'accent' : 'neutral'}
        />
      </View>
      {manageable ? (
        // Their own wrapping line: two buttons do not fit beside a name on a phone.
        <View style={styles.actions}>
          <Button
            label={TRANSFER_LABEL}
            variant="secondary"
            loading={transferring}
            disabled={disabled}
            accessibilityLabel={transferOwnershipLabel(name)}
            onPress={onTransfer}
          />
          <Button
            label="Remove"
            variant="secondary"
            loading={removing}
            disabled={disabled}
            accessibilityLabel={removeMemberLabel(name)}
            onPress={onRemove}
          />
        </View>
      ) : null}
    </View>
  );
}

type InvitationsQuery = ReturnType<typeof useInvitations>;

const FILTERS: { value: InvitationFilter; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'ALL', label: 'All' },
];

function InvitationsPanel({
  query,
  filter,
  onFilter,
  denied,
  checking,
  stillDenied,
  onCheckAgain,
  busy,
  disabled,
  onResend,
  onRevoke,
}: {
  query: InvitationsQuery;
  filter: InvitationFilter;
  onFilter: (f: InvitationFilter) => void;
  denied: boolean;
  checking: boolean;
  stillDenied: boolean;
  onCheckAgain: () => void;
  busy: { kind: ActionKind; invitationId: string } | null;
  disabled: boolean;
  onResend: (i: InvitationDto) => void;
  onRevoke: (i: InvitationDto) => void;
}) {
  const items = query.data;
  let body;
  if (denied) {
    body = (
      <View style={styles.stack}>
        <Banner tone="info" message={PERMISSION_CHANGED_MESSAGE} />
        {stillDenied && !checking ? <Banner tone="info" message={STILL_NO_ACCESS_MESSAGE} /> : null}
        <Button
          label={CHECK_AGAIN_LABEL}
          variant="secondary"
          loading={checking}
          accessibilityLabel={CHECK_AGAIN_ACCESSIBILITY_LABEL}
          onPress={onCheckAgain}
        />
      </View>
    );
  } else if (items) {
    body = (
      <>
        {query.isError && !query.isFetching ? (
          <View style={styles.stack}>
            <Banner tone="error" message="Showing saved invitations. We couldn't refresh them." />
            <Button label="Retry" variant="secondary" onPress={() => void query.refetch()} />
          </View>
        ) : null}
        {items.length === 0 ? (
          <EmptyState
            title={filter === 'PENDING' ? 'No pending invitations' : 'No invitations yet'}
            description="Invite someone by email or username to plan this trip together."
          />
        ) : (
          <View style={styles.list} accessibilityRole="list">
            {items.map((invitation) => (
              <InvitationRow
                key={invitation.id}
                invitation={invitation}
                busy={busy}
                disabled={disabled}
                onResend={() => onResend(invitation)}
                onRevoke={() => onRevoke(invitation)}
              />
            ))}
          </View>
        )}
      </>
    );
  } else if (query.isError) {
    body = (
      <EmptyState
        title="Could not load invitations"
        description={describeInvitationError(query.error, 'load')}
        action={<Button label="Retry" variant="secondary" onPress={() => void query.refetch()} />}
      />
    );
  } else {
    body = <EmptyState loading title="Loading invitations" />;
  }

  return (
    <View style={styles.section}>
      <Text variant="heading" accessibilityRole="header" aria-level={2}>
        Invitations
      </Text>
      {denied ? null : (
        <View role="tablist" aria-label="Invitation filter" style={styles.filters}>
          {FILTERS.map(({ value, label }) => {
            const selected = value === filter;
            return (
              <Pressable
                key={value}
                role="tab"
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected }}
                aria-selected={selected}
                onPress={() => onFilter(value)}
                style={[styles.chip, selected && styles.chipSelected]}
              >
                <Text variant="label" color={selected ? 'onPrimary' : 'primary'}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {body}
    </View>
  );
}

function InvitationRow({
  invitation,
  busy,
  disabled,
  onResend,
  onRevoke,
}: {
  invitation: InvitationDto;
  busy: { kind: ActionKind; invitationId: string } | null;
  disabled: boolean;
  onResend: () => void;
  onRevoke: () => void;
}) {
  // The server's own (effective) status: never re-derived from the device clock.
  const status = invitation.status;
  const open = status === 'PENDING';
  const mine = busy?.invitationId === invitation.id ? busy.kind : null;
  const created = formatInstant(invitation.createdAt);
  const expires = formatInstant(invitation.expiresAt);
  const lastSend = formatInstant(invitation.lastSentAt);
  const resentSince = invitation.lastSentAt !== invitation.createdAt;
  const invitee = formatInviteeIdentity(invitation);
  // Only an email invitation can be resent (the server refuses the others). Revoke is for both.
  const resendable = invitation.inviteeType === 'EMAIL';
  return (
    <View style={styles.invitation} accessibilityRole="listitem">
      <View style={styles.rowText}>
        <Text variant="label" selectable>
          {invitee}
        </Text>
        <Badge label={INVITATION_STATUS_LABEL[status]} tone={open ? 'accent' : 'neutral'} />
        {created ? <Text variant="caption" color="muted">{`Created ${created}`}</Text> : null}
        {expires && (open || status === 'EXPIRED') ? (
          <Text variant="caption" color="muted">
            {`${open ? 'Expires' : 'Expired'} ${expires}`}
          </Text>
        ) : null}
        {lastSend && resentSince ? (
          <Text variant="caption" color="muted">{`Last send recorded ${lastSend}`}</Text>
        ) : null}
      </View>
      {open ? (
        <View style={styles.actions}>
          {resendable ? (
            <Button
              label="Resend"
              variant="secondary"
              loading={mine === 'resend'}
              disabled={disabled || busy !== null}
              accessibilityLabel={resendLabel(invitee)}
              accessibilityHint={resendHint(invitee)}
              onPress={onResend}
            />
          ) : null}
          <Button
            label="Revoke"
            variant="secondary"
            loading={mine === 'revoke'}
            disabled={disabled || busy !== null}
            accessibilityLabel={revokeLabel(invitee)}
            accessibilityHint={revokeHint(invitee)}
            onPress={onRevoke}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { padding: spacing.xl, gap: spacing.lg },
  section: { gap: spacing.md },
  divider: { height: 1, backgroundColor: colors.border },
  header: { gap: spacing.md },
  headerWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerText: { flex: 1, gap: 2 },
  headerAction: { minWidth: 140 },
  fullWidth: { width: '100%' },
  stack: { gap: spacing.md },
  list: { gap: spacing.sm },
  member: { gap: spacing.sm },
  manageable: {
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
  },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  rowText: { flex: 1, gap: spacing.xs, alignItems: 'flex-start' },
  invitation: {
    gap: spacing.md,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  filters: { flexDirection: 'row', gap: spacing.sm },
  chip: {
    minHeight: MIN_TOUCH,
    minWidth: 72,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  chipSelected: { backgroundColor: colors.primary },
});
