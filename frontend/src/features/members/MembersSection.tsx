import { router } from 'expo-router';
import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import type { InvitationDto, InvitationFilter, MemberDto } from '@/api/collaboration';
import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { StatusChip } from '@/components/StatusChip';
import { Banner } from '@/components/Banner';
import { ChipGroup } from '@/components/ChipGroup';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { LoadError } from '@/components/LoadError';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { formatInstant } from '@/features/trips/format';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import { inviteHref } from './hrefs';
import { initialsOf } from './initials';
import { INVITATION_STATUS_LABEL, invitationTone } from './invitationStatus';
import { formatInviteeIdentity } from './inviteeIdentity';
import { memberName } from './memberName';
import { EMAIL_DELIVERY_AVAILABLE } from './delivery';
import {
  CHECK_AGAIN_ACCESSIBILITY_LABEL,
  CHECK_AGAIN_LABEL,
  describeInvitationError,
  invitationActionsLabel,
  memberActionsLabel,
  PERMISSION_CHANGED_MESSAGE,
  REMOVE_CONFIRM_LABEL,
  removeMemberLabel,
  resendLabel,
  revokeLabel,
  STILL_NO_ACCESS_MESSAGE,
  TRANSFER_LABEL,
  transferOwnershipLabel,
} from './messages';
import type { Collaboration } from './useCollaboration';

type Props = {
  tripId: string;
  /** What the trip says about the signed-in user (cosmetic: the server decides every request). */
  isOwner: boolean;
  /** The section is the one being looked at. */
  active: boolean;
  collaboration: Collaboration;
};

/** The one menu open in this section: whose it is. */
type OpenMenu = { user: string | null; kind: 'member' | 'invitation'; id: string };
type MenuControl = { open: boolean; onOpen: (open: boolean) => void };

/**
 * The Members section of a trip: who is in it and, for its owner, the invitations. It only draws:
 * what is read, written and in progress belongs to `useCollaboration`.
 */
export function MembersSection({ tripId, isOwner, active, collaboration }: Props) {
  const { members, invitations, canManage, held, removing, transferring, action } = collaboration;
  const { userId } = collaboration;
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  // A menu closes when the section is no longer the one looked at (it floats above the page and
  // would stay), when the account changes, when nothing may start, when the permission behind it
  // is gone and when its row is. Adjusted while rendering.
  if (menu) {
    const stale =
      menu.user !== userId ||
      !active ||
      held ||
      !canManage ||
      (menu.kind === 'member'
        ? removing !== null ||
          !members.data?.some((m) => m.userId === menu.id && m.role === 'MEMBER')
        : action !== null ||
          collaboration.denied ||
          !invitations.data?.some((i) => i.id === menu.id && i.status === 'PENDING'));
    if (stale) setMenu(null);
  }

  const control = (kind: OpenMenu['kind'], id: string): MenuControl => ({
    open: menu?.kind === kind && menu.id === id,
    // A late close from one menu never closes the one opened since.
    onOpen: (open) =>
      setMenu((now) => {
        if (open) return { user: userId, kind, id };
        return now?.kind === kind && now.id === id ? null : now;
      }),
  });

  return (
    <View style={styles.page} accessibilityLabel="Members and invitations">
      <MembersPanel
        tripId={tripId}
        isOwner={isOwner}
        collaboration={collaboration}
        control={(id) => control('member', id)}
        busy={held || removing !== null || transferring !== null}
      />
      {isOwner ? (
        <InvitationsPanel
          collaboration={collaboration}
          control={(id) => control('invitation', id)}
        />
      ) : null}
    </View>
  );
}

function MembersPanel({
  tripId,
  isOwner,
  collaboration,
  control,
  busy,
}: {
  tripId: string;
  isOwner: boolean;
  collaboration: Collaboration;
  control: (userId: string) => MenuControl;
  busy: boolean;
}) {
  const { members, userId, canManage, held, removing, transferring } = collaboration;
  // Where the focus goes when the row holding it is gone (removed, or no longer manageable).
  const heading = useRef<ComponentRef<typeof View>>(null);
  const focusHeading = () => focusWithoutScroll(heading.current);
  const items = members.data;
  let body;
  if (items) {
    body = (
      <>
        {members.isError && !members.isFetching ? (
          <Banner
            tone="error"
            message="Showing saved members. We couldn't refresh them."
            action={
              <Button
                label="Try again"
                variant="secondary"
                onPress={() => void members.refetch()}
              />
            }
          />
        ) : null}
        <View accessibilityRole="list">
          {items.map((member, index) => (
            <MemberRow
              key={member.userId}
              member={member}
              first={index === 0}
              you={member.userId === userId}
              // Cosmetic, as every owner control: the server decides. Never beside the owner.
              manageable={canManage && member.role === 'MEMBER' && member.userId !== userId}
              pending={removing === member.userId || transferring === member.userId}
              disabled={busy}
              menu={control(member.userId)}
              onRemove={() => collaboration.remove(member)}
              onTransfer={() => collaboration.transfer(member)}
              onActionsLost={focusHeading}
            />
          ))}
        </View>
        {/* An owner sees the Invite button in the header: no sentence repeats it. */}
        {items.length <= 1 && !canManage ? (
          <EmptyState compact title="You're the only one here for now." />
        ) : null}
      </>
    );
  } else if (members.isError) {
    body = (
      <LoadError
        title="Could not load members"
        description="Check your connection and try again."
        onRetry={() => void members.refetch()}
      />
    );
  } else {
    body = <EmptyState loading title="Loading members" />;
  }

  return (
    <Card padding="default" style={styles.panel}>
      <SectionHeader
        ref={heading}
        title="Trip members"
        detail={items ? `${items.length} ${items.length === 1 ? 'member' : 'members'}` : null}
        action={
          isOwner && canManage ? (
            <Button
              label="Invite"
              onPress={() => router.push(inviteHref(tripId))}
              disabled={held}
              accessibilityHint="Opens a form to invite someone by email or username"
            />
          ) : null
        }
      />
      {body}
    </Card>
  );
}

/** The overflow button of a row and its menu. */
function RowMenu({
  label,
  options,
  menu,
  disabled,
  pending,
  onLost,
}: {
  label: string;
  options: MenuOption[];
  menu: MenuControl;
  disabled: boolean;
  pending: boolean;
  /** Web: the button is going away while the keyboard focus was its own. */
  onLost: () => void;
}) {
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const latest = useRef({ open: menu.open, pending, onLost });
  useLayoutEffect(() => {
    latest.current = { open: menu.open, pending, onLost };
  });
  // Runs before the button leaves the page, however that came about: its row was removed, the
  // invitation stopped being pending, or the permission to manage it went.
  useLayoutEffect(() => {
    const node = trigger.current as unknown;
    return () => {
      if (Platform.OS !== 'web' || typeof document === 'undefined') return;
      const { open, pending: running, onLost: lost } = latest.current;
      const active = document.activeElement;
      // Its menu or itself had the focus; or its own action was running and the focus has not
      // gone anywhere else (the confirmation closed and left it on the page).
      if (open || active === node || (running && (!active || active === document.body))) lost();
    };
  }, []);
  return (
    <>
      <IconButton
        ref={trigger}
        icon="ellipsis-horizontal"
        label={label}
        expanded={menu.open}
        // Not disabled while its own request runs: the button keeps the focus and ignores presses.
        disabled={disabled && !pending}
        loading={pending}
        onPress={() => menu.onOpen(!menu.open)}
      />
      {menu.open ? (
        <MenuList
          label={label}
          trigger={trigger}
          align="end"
          onClose={() => menu.onOpen(false)}
          options={options}
        />
      ) : null}
    </>
  );
}

function MemberRow({
  member,
  first,
  you,
  manageable,
  pending,
  disabled,
  menu,
  onRemove,
  onTransfer,
  onActionsLost,
}: {
  member: MemberDto;
  first: boolean;
  you: boolean;
  manageable: boolean;
  /** This member's removal or transfer is under way. */
  pending: boolean;
  disabled: boolean;
  menu: MenuControl;
  onRemove: () => void;
  onTransfer: () => void;
  onActionsLost: () => void;
}) {
  const name = memberName(member);
  return (
    <View style={[styles.row, !first && styles.separated]} accessibilityRole="listitem">
      <Avatar initials={initialsOf(member.displayName)} />
      <View style={styles.rowText}>
        <Text variant="label" numberOfLines={1}>
          {name}
        </Text>
        {member.role !== 'MEMBER' || you ? (
          <View style={styles.meta}>
            <StatusChip status={member.role} defaultStatus="MEMBER" label="Owner" tone="brand" />
            {you ? (
              <Text variant="caption" color="muted">
                You
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
      {manageable || pending ? (
        <RowMenu
          onLost={onActionsLost}
          label={memberActionsLabel(name)}
          menu={menu}
          disabled={disabled}
          pending={pending}
          options={[
            {
              key: 'transfer',
              label: TRANSFER_LABEL,
              accessibilityLabel: transferOwnershipLabel(name),
              icon: 'swap-horizontal-outline',
              opensSurface: true,
              onSelect: onTransfer,
            },
            {
              key: 'remove',
              label: REMOVE_CONFIRM_LABEL,
              accessibilityLabel: removeMemberLabel(name),
              icon: 'person-remove-outline',
              danger: true,
              opensSurface: true,
              onSelect: onRemove,
            },
          ]}
        />
      ) : null}
    </View>
  );
}

/** Web: puts the focus on an element without moving the page to it. */
function focusWithoutScroll(node: unknown) {
  if (Platform.OS !== 'web') return;
  (node as { focus?: (options: { preventScroll: boolean }) => void } | null)?.focus?.({
    preventScroll: true,
  });
}

const FILTERS: { value: InvitationFilter; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'ALL', label: 'All' },
];

function InvitationsPanel({
  collaboration,
  control,
}: {
  collaboration: Collaboration;
  control: (invitationId: string) => MenuControl;
}) {
  const { invitations: query, filter, denied, checking, stillDenied } = collaboration;
  const items = query.data;
  const heading = useRef<ComponentRef<typeof View>>(null);
  const focusHeading = () => focusWithoutScroll(heading.current);
  // Counted only from a pending list that is current: never from a refused or out-of-date one
  // (the list of all of them is capped, so it cannot be counted).
  const count =
    !denied && filter === 'PENDING' && items && !query.isError ? `${items.length} pending` : null;

  let body;
  if (denied) {
    body = (
      <View style={styles.stack}>
        {/* Not announced here: the toast that comes with the refusal already says it. */}
        <Banner tone="info" message={PERMISSION_CHANGED_MESSAGE} />
        {stillDenied && !checking ? (
          <Banner tone="info" message={STILL_NO_ACCESS_MESSAGE} announce />
        ) : null}
        <Button
          label={CHECK_AGAIN_LABEL}
          variant="secondary"
          loading={checking}
          accessibilityLabel={CHECK_AGAIN_ACCESSIBILITY_LABEL}
          onPress={collaboration.checkAgain}
        />
      </View>
    );
  } else if (items) {
    body = (
      <>
        {query.isError && !query.isFetching ? (
          <Banner
            tone="error"
            message="Showing saved invitations. We couldn't refresh them."
            action={
              <Button label="Try again" variant="secondary" onPress={() => void query.refetch()} />
            }
          />
        ) : null}
        {items.length === 0 ? (
          <EmptyState
            compact
            title={filter === 'PENDING' ? 'No pending invitations' : 'No invitations yet'}
          />
        ) : (
          <View accessibilityRole="list">
            {items.map((invitation, index) => (
              <InvitationRow
                key={invitation.id}
                invitation={invitation}
                first={index === 0}
                collaboration={collaboration}
                menu={control(invitation.id)}
                onActionsLost={focusHeading}
              />
            ))}
          </View>
        )}
      </>
    );
  } else if (query.isError) {
    body = (
      <LoadError
        title="Could not load invitations"
        description={describeInvitationError(query.error, 'load')}
        onRetry={() => void query.refetch()}
      />
    );
  } else {
    body = <EmptyState loading title="Loading invitations" />;
  }

  return (
    <Card padding="default" style={styles.panel}>
      <SectionHeader
        ref={heading}
        title="Invitations"
        detail={count}
        action={
          denied ? null : (
            <ChipGroup
              label="Invitation filter"
              kind="segmented"
              options={FILTERS}
              value={filter}
              onChange={collaboration.setFilter}
            />
          )
        }
      />
      {body}
    </Card>
  );
}

function InvitationRow({
  invitation,
  first,
  collaboration,
  menu,
  onActionsLost,
}: {
  invitation: InvitationDto;
  first: boolean;
  collaboration: Collaboration;
  menu: MenuControl;
  onActionsLost: () => void;
}) {
  const { action, held } = collaboration;
  // The server's own (effective) status: never re-derived from the device clock.
  const status = invitation.status;
  const open = status === 'PENDING';
  const pending = action?.invitationId === invitation.id;
  const created = formatInstant(invitation.createdAt);
  const expires = formatInstant(invitation.expiresAt);
  const lastSend = formatInstant(invitation.lastSentAt);
  const resentSince = invitation.lastSentAt !== invitation.createdAt;
  const invitee = formatInviteeIdentity(invitation);
  const byEmail = invitation.inviteeType === 'EMAIL';

  // Both kinds can be resent (the server emails a username invitation to the account's own address, which
  // is never shown here). Revoke is for both.
  const options: MenuOption[] = [
    ...(EMAIL_DELIVERY_AVAILABLE
      ? [
          {
            key: 'resend',
            label: 'Resend',
            accessibilityLabel: resendLabel(invitee),
            icon: 'refresh-outline' as const,
            onSelect: () => collaboration.resend(invitation),
          },
        ]
      : []),
    {
      key: 'revoke',
      label: 'Revoke',
      accessibilityLabel: revokeLabel(invitee),
      icon: 'close-circle-outline',
      danger: true,
      opensSurface: true,
      onSelect: () => collaboration.revoke(invitation),
    },
  ];

  return (
    <View style={[styles.row, !first && styles.separated]} accessibilityRole="listitem">
      <View style={styles.kind}>
        <Icon name={byEmail ? 'mail-outline' : 'person-outline'} size={20} color={colors.primary} />
      </View>
      <View style={styles.rowText}>
        <Text variant="label" selectable>
          {invitee}
        </Text>
        <Badge label={INVITATION_STATUS_LABEL[status]} tone={invitationTone(status)} />
        {created ? <Text variant="caption" color="muted">{`Created ${created}`}</Text> : null}
        {expires && (open || status === 'EXPIRED') ? (
          <Text variant="caption" color="muted">
            {`${open ? 'Expires' : 'Expired'} ${expires}`}
          </Text>
        ) : null}
        {lastSend && resentSince && EMAIL_DELIVERY_AVAILABLE ? (
          <Text variant="caption" color="muted">{`Last send recorded ${lastSend}`}</Text>
        ) : null}
      </View>
      {open ? (
        <RowMenu
          onLost={onActionsLost}
          label={invitationActionsLabel(invitee)}
          menu={menu}
          disabled={held || action !== null}
          pending={pending}
          options={options}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: spacing.lg },
  panel: { gap: spacing.md },
  stack: { gap: spacing.md },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  separated: { borderTopWidth: 1, borderTopColor: colors.border },
  // `minWidth: 0` lets a long name or address shrink instead of pushing the menu off screen.
  rowText: { flex: 1, minWidth: 0, gap: spacing.xs, alignItems: 'flex-start' },
  meta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  kind: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
