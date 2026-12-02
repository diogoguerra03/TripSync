import { memo, useEffect, useRef, type ComponentRef, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';

import type { ChecklistItemDto } from '@/api/checklists';
import { IconButton } from '@/components/IconButton';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { Text } from '@/components/Text';
import { spacing } from '@/theme';

import { Checkbox } from './Checkbox';
import { useVanishingFocus } from './vanishingFocus';

export type ItemRowProps = {
  item: ChecklistItemDto;
  /** Who it is assigned to, as written; null for nobody. */
  assignee: string | null;
  menuOpen: boolean;
  /** Being saved. */
  busy: boolean;
  disabled: boolean;
  /** Where it can go among the items shown; both false while an order is being saved. */
  canUp: boolean;
  canDown: boolean;
  onToggle: (item: ChecklistItemDto) => void;
  onMenu: (itemId: string | null) => void;
  onEdit: (item: ChecklistItemDto) => void;
  onDelete: (item: ChecklistItemDto) => void;
  /** `trigger`: the row's menu button, which should keep the focus. */
  onMove: (item: ChecklistItemDto, step: -1 | 1, trigger: RefObject<unknown>) => void;
  /** Web: the row is going with the focus in it. */
  onVanish: (itemId: string) => void;
  /** The row's checkbox, for focus to be sent to. */
  register: (itemId: string, node: unknown) => void;
};

/** One item: tick it, read it, or open its menu. Memoised: a checklist can have a hundred. */
export const ChecklistItemRow = memo(function ChecklistItemRow({
  item,
  assignee,
  menuOpen,
  busy,
  disabled,
  canUp,
  canDown,
  onToggle,
  onMenu,
  onEdit,
  onDelete,
  onMove,
  onVanish,
  register,
}: ItemRowProps) {
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const box = useRef<ComponentRef<typeof View>>(null);
  const row = useVanishingFocus(() => onVanish(item.id));
  const { id, title, completed } = item;
  useEffect(() => {
    register(id, box.current);
    return () => register(id, null);
  }, [id, register]);

  const options: MenuOption[] = [
    {
      key: 'edit',
      label: 'Edit item',
      accessibilityLabel: `Edit ${title}`,
      icon: 'create-outline',
      opensSurface: true,
      onSelect: () => onEdit(item),
    },
  ];
  if (canUp) {
    options.push({
      key: 'up',
      label: 'Move up',
      accessibilityLabel: `Move ${title} up`,
      icon: 'arrow-up',
      onSelect: () => onMove(item, -1, trigger),
    });
  }
  if (canDown) {
    options.push({
      key: 'down',
      label: 'Move down',
      accessibilityLabel: `Move ${title} down`,
      icon: 'arrow-down',
      onSelect: () => onMove(item, 1, trigger),
    });
  }
  options.push({
    key: 'delete',
    label: 'Delete item',
    accessibilityLabel: `Delete ${title}`,
    icon: 'trash-outline',
    danger: true,
    opensSurface: true,
    onSelect: () => onDelete(item),
  });

  return (
    <View ref={row} role="listitem" style={styles.row}>
      <Checkbox
        ref={box}
        label={assignee ? `${title}, assigned to ${assignee}` : title}
        checked={completed}
        busy={busy}
        disabled={disabled}
        onToggle={() => onToggle(item)}
      >
        <View style={styles.text}>
          <Text color={completed ? 'muted' : 'text'} style={completed ? styles.done : undefined}>
            {title}
          </Text>
          {assignee ? (
            <Text variant="caption" color="muted" numberOfLines={2}>
              {assignee}
            </Text>
          ) : null}
        </View>
      </Checkbox>
      <IconButton
        ref={trigger}
        icon="ellipsis-horizontal"
        label={`Actions for ${title}`}
        expanded={menuOpen}
        disabled={disabled}
        busy={busy}
        onPress={() => onMenu(menuOpen ? null : id)}
      />
      {menuOpen ? (
        <MenuList
          label={`Actions for ${title}`}
          trigger={trigger}
          align="end"
          onClose={() => onMenu(null)}
          options={options}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  text: { flex: 1, minWidth: 0, paddingVertical: spacing.xs },
  done: { textDecorationLine: 'line-through' },
});
