import { useRef, useState, type ComponentRef } from 'react';
import type { View } from 'react-native';

import { IconButton } from '@/components/IconButton';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { LEAVE_LABEL } from '@/features/members/messages';

export const TRIP_ACTIONS_LABEL = 'Trip actions';

type Props = {
  /** What the trip says about the signed-in user (cosmetic: the server decides every request). */
  isOwner: boolean;
  /** False while a delete is unconfirmed: the page offers a check instead of another delete. */
  canDelete: boolean;
  /** The page is the one being looked at. */
  active: boolean;
  /** An ownership transfer is running: no trip action may start. */
  disabled: boolean;
  /** The trip is being deleted or left. */
  pending: boolean;
  /** Changes when what the menu was opened on does (account, section): the menu closes. */
  context: string;
  onEdit: () => void;
  onDelete: () => void;
  onLeave: () => void;
};

/** The overflow menu of a trip's header: what its owner, or a member, can do to the whole trip. */
export function TripActionsMenu({
  isOwner,
  canDelete,
  active,
  disabled,
  pending,
  context,
  onEdit,
  onDelete,
  onLeave,
}: Props) {
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const scope = `${context}:${isOwner}:${canDelete}`;
  const [openFor, setOpenFor] = useState<string | null>(null);
  // Adjusted while rendering: a menu never outlives the page, permission or state it was opened in.
  if (openFor !== null && (openFor !== scope || !active || disabled || pending)) setOpenFor(null);
  const open = openFor === scope;

  const options: MenuOption[] = isOwner
    ? [
        {
          key: 'edit',
          label: 'Edit trip',
          icon: 'create-outline',
          opensSurface: true,
          onSelect: onEdit,
        },
        ...(canDelete
          ? [
              {
                key: 'delete',
                label: 'Delete trip',
                icon: 'trash-outline' as const,
                danger: true,
                opensSurface: true,
                onSelect: onDelete,
              },
            ]
          : []),
      ]
    : [
        {
          key: 'leave',
          label: LEAVE_LABEL,
          icon: 'exit-outline',
          danger: true,
          opensSurface: true,
          onSelect: onLeave,
        },
      ];

  return (
    <>
      <IconButton
        ref={trigger}
        icon="ellipsis-vertical"
        label={TRIP_ACTIONS_LABEL}
        expanded={open}
        disabled={disabled}
        loading={pending}
        onPress={() => setOpenFor(open ? null : scope)}
      />
      {open ? (
        <MenuList
          label={TRIP_ACTIONS_LABEL}
          trigger={trigger}
          align="end"
          onClose={() => setOpenFor(null)}
          options={options}
        />
      ) : null}
    </>
  );
}
