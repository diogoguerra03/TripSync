import { router } from 'expo-router';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { InvitationDto, InvitationFilter, MemberDto } from '@/api/collaboration';
import { Avatar } from '@/components/Avatar';
import { Badge } from '@/components/Badge';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { spaceSelects } from '@/components/spaceSelects';
import { Text } from '@/components/Text';
import { formatInstant } from '@/features/trips/format';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import { inviteHref } from './hrefs';
import { initialsOf } from './initials';
import { INVITATION_STATUS_LABEL } from './invitationStatus';
import { formatInviteeIdentity } from './inviteeIdentity';
import { memberName } from './memberName';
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

function SectionHeader({
  title,
  detail,
  action,
}: {
  title: string;
  detail: string | null;
  action?: ReactNode;
}) {
  return (
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text variant="heading" accessibilityRole="header" aria-level={2}>
          {title}
        </Text>
        {detail ? (
          <Text variant="caption" color="muted">
            {detail}
          </Text>
        ) : null}
      </View>
      {action}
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
            />
          ))}
        </View>
        {items.length <= 1 ? (
          <Text color="muted">
            {canManage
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
    <Card style={styles.panel}>
      <SectionHeader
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
}: {
  label: string;
  options: MenuOption[];
  menu: MenuControl;
  disabled: boolean;
  pending: boolean;
}) {
  const trigger = useRef<ComponentRef<typeof View>>(null);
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
}) {
  const name = memberName(member);
  const owner = member.role === 'OWNER';
  return (
    <View style={[styles.row, !first && styles.separated]} accessibilityRole="listitem">
      <Avatar initials={initialsOf(member.displayName)} />
      <View style={styles.rowText}>
        <Text variant="label" numberOfLines={1}>
          {name}
        </Text>
        <View style={styles.meta}>
          <Badge label={owner ? 'Owner' : 'Member'} tone={owner ? 'accent' : 'neutral'} />
          {you ? (
            <Text variant="caption" color="muted">
              You
            </Text>
          ) : null}
        </View>
      </View>
      {manageable || pending ? (
        <RowMenu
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

const FILTERS: { value: InvitationFilter; label: string }[] = [
  { value: 'PENDING', label: 'Pending' },
  { value: 'ALL', label: 'All' },
];

function FilterControl({
  value,
  onChange,
}: {
  value: InvitationFilter;
  onChange: (value: InvitationFilter) => void;
}) {
  return (
    <View role="tablist" aria-label="Invitation filter" style={styles.segments}>
      {FILTERS.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            role="tab"
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            aria-selected={selected}
            onPress={() => onChange(option.value)}
            {...spaceSelects(() => onChange(option.value))}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text variant="label" color={selected ? 'primary' : 'muted'}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function InvitationsPanel({
  collaboration,
  control,
}: {
  collaboration: Collaboration;
  control: (invitationId: string) => MenuControl;
}) {
  const { invitations: query, filter, denied, checking, stillDenied } = collaboration;
  const items = query.data;
  // Counted only from a pending list that is current: never from a refused or out-of-date one
  // (the list of all of them is capped, so it cannot be counted).
  const count =
    !denied && filter === 'PENDING' && items && !query.isError ? `${items.length} pending` : null;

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
          onPress={collaboration.checkAgain}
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
          <View accessibilityRole="list">
            {items.map((invitation, index) => (
              <InvitationRow
                key={invitation.id}
                invitation={invitation}
                first={index === 0}
                collaboration={collaboration}
                menu={control(invitation.id)}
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
    <Card style={styles.panel}>
      <SectionHeader
        title="Invitations"
        detail={count}
        action={denied ? null : <FilterControl value={filter} onChange={collaboration.setFilter} />}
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
}: {
  invitation: InvitationDto;
  first: boolean;
  collaboration: Collaboration;
  menu: MenuControl;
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

  // Only an email invitation can be resent (the server refuses the others). Revoke is for both.
  const options: MenuOption[] = [
    ...(byEmail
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
        <RowMenu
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
  panel: { padding: spacing.lg, gap: spacing.md },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerText: { flexGrow: 1, flexShrink: 1, gap: 2 },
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
  segments: {
    flexDirection: 'row',
    gap: spacing.xs,
    padding: spacing.xs,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceMuted,
  },
  segment: {
    minHeight: MIN_TOUCH,
    minWidth: 72,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  segmentSelected: { backgroundColor: colors.surface },
});
