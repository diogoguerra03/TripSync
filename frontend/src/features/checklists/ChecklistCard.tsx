import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  type ComponentRef,
  type RefObject,
} from 'react';
import { StyleSheet, View } from 'react-native';

import type { ChecklistDto, ChecklistItemDto } from '@/api/checklists';
import { Card } from '@/components/Card';
import { IconButton } from '@/components/IconButton';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { Text } from '@/components/Text';
import { ProportionBar } from '@/features/expenses/ProportionBar';
import { useStable } from '@/features/expenses/useProgressive';
import { spacing } from '@/theme';

import { targets } from './checklistCache';
import { ChecklistItemRow } from './ChecklistItemRow';
import { newItemLimit, progressLabel, progressOf } from './logic';
import { QuickAddItem, type AddResult } from './QuickAddItem';
import { focusNode, useVanishingFocus } from './vanishingFocus';

export type ChecklistActions = {
  onToggle: (list: ChecklistDto, item: ChecklistItemDto) => unknown;
  onAdd: (list: ChecklistDto, title: string) => Promise<AddResult | undefined>;
  onEditItem: (list: ChecklistDto, item: ChecklistItemDto) => void;
  onDeleteItem: (list: ChecklistDto, item: ChecklistItemDto) => void;
  /** `visible`: the items shown, in order: the move is among them. */
  onMoveItem: (
    list: ChecklistDto,
    item: ChecklistItemDto,
    step: -1 | 1,
    visible: string[],
    trigger: RefObject<unknown>,
  ) => void;
  onRename: (list: ChecklistDto) => void;
  onDelete: (list: ChecklistDto) => void;
  /** `trigger`: the card's menu button, which should keep the focus. */
  onMove: (list: ChecklistDto, step: -1 | 1, trigger: unknown) => void;
  /** Web: the card is going with the focus in it. */
  onVanish: () => void;
};

type CardProps = ChecklistActions & {
  list: ChecklistDto;
  /** Where the checklist can go; both false while the order is being saved. */
  canEarlier: boolean;
  canLater: boolean;
  hideCompleted: boolean;
  /** Who an assignee id is, as written. */
  assigneeName: (userId: string) => string;
  /** The open menu: a target of `targets`, or null. */
  menu: string | null;
  onMenu: (menu: string | null) => void;
  /** The targets with a write in flight. */
  writing: ReadonlySet<string>;
  disabled: boolean;
  /** Items across the trip, for its limit. */
  tripTotal: number;
  /** The only checklist of the trip: the section already shows this very progress. */
  alone?: boolean;
  /** How many of the shown items are mounted so far (all of them, soon). */
  rowLimit?: number;
};

/** Memoised: a menu or a write somewhere else in the section leaves this card alone. */
export const ChecklistCard = memo(function ChecklistCard({
  list,
  canEarlier,
  canLater,
  hideCompleted,
  assigneeName,
  menu,
  onMenu,
  writing,
  disabled,
  tripTotal,
  alone = false,
  rowLimit = Infinity,
  onMove,
  ...actions
}: CardProps) {
  const visible = hideCompleted ? list.items.filter((i) => !i.completed) : list.items;
  const visibleIds = visible.map((i) => i.id);
  const rows = visible.slice(0, rowLimit);
  const hidden = list.items.length - visible.length;
  const progress = progressOf(list.items);
  const ordering = writing.has(targets.itemOrder(list.id));
  const saving = writing.has(targets.list(list.id));

  const trigger = useRef<ComponentRef<typeof View>>(null);
  const heading = useRef<ComponentRef<typeof View>>(null);
  const card = useVanishingFocus(actions.onVanish);
  const boxes = useRef(new Map<string, unknown>());
  // What was on screen, for the row that goes: its neighbours.
  const shown = useRef(visibleIds);
  useLayoutEffect(() => {
    shown.current = visibleIds;
  });

  const register = useCallback((itemId: string, node: unknown) => {
    if (node) boxes.current.set(itemId, node);
    else boxes.current.delete(itemId);
  }, []);
  /** To the next row that stays, else the one before, else the checklist's heading. */
  const itemVanished = useStable((itemId: string) => {
    const before = shown.current;
    const at = before.indexOf(itemId);
    const near = [...before.slice(at + 1), ...before.slice(0, Math.max(at, 0)).reverse()];
    const next = near.find((id) => visibleIds.includes(id) && boxes.current.has(id));
    if (!focusNode(next && boxes.current.get(next))) focusNode(heading.current);
  });
  const toggle = useStable((item: ChecklistItemDto) => void actions.onToggle(list, item));
  const edit = useStable((item: ChecklistItemDto) => actions.onEditItem(list, item));
  const remove = useStable((item: ChecklistItemDto) => void actions.onDeleteItem(list, item));
  const move = useStable(
    (item: ChecklistItemDto, step: -1 | 1, from: RefObject<unknown>) =>
      void actions.onMoveItem(list, item, step, visibleIds, from),
  );
  const itemMenu = useStable((itemId: string | null) =>
    onMenu(itemId === null ? null : targets.item(itemId)),
  );

  const moveList = useStable((step: -1 | 1) => void onMove(list, step, trigger.current));

  const options: MenuOption[] = [
    {
      key: 'rename',
      label: 'Rename checklist',
      accessibilityLabel: `Rename ${list.title}`,
      icon: 'create-outline',
      opensSurface: true,
      onSelect: () => actions.onRename(list),
    },
  ];
  if (canEarlier) {
    options.push({
      key: 'earlier',
      label: 'Move earlier',
      accessibilityLabel: `Move ${list.title} earlier`,
      icon: 'arrow-up',
      onSelect: () => moveList(-1),
    });
  }
  if (canLater) {
    options.push({
      key: 'later',
      label: 'Move later',
      accessibilityLabel: `Move ${list.title} later`,
      icon: 'arrow-down',
      onSelect: () => moveList(1),
    });
  }
  if (list.canDelete) {
    options.push({
      key: 'delete',
      label: 'Delete checklist',
      accessibilityLabel: `Delete ${list.title}`,
      icon: 'trash-outline',
      danger: true,
      opensSurface: true,
      onSelect: () => void actions.onDelete(list),
    });
  }
  const menuKey = targets.list(list.id);
  const menuOpen = menu === menuKey;

  return (
    <Card padding="dense">
      <View ref={card} role="group" aria-label={list.title} style={styles.content}>
        <View style={styles.header}>
          <View ref={heading} tabIndex={-1} style={styles.title}>
            <Text variant="heading" accessibilityRole="header" aria-level={3}>
              {list.title}
            </Text>
            {alone ? null : (
              <Text variant="caption" color="muted">
                {progressLabel(progress)}
              </Text>
            )}
          </View>
          <IconButton
            ref={trigger}
            icon="ellipsis-vertical"
            label={`Checklist actions for ${list.title}`}
            expanded={menuOpen}
            disabled={disabled}
            loading={saving}
            onPress={() => onMenu(menuOpen ? null : menuKey)}
          />
          {menuOpen ? (
            <MenuList
              label={`Checklist actions for ${list.title}`}
              trigger={trigger}
              align="end"
              onClose={() => onMenu(null)}
              options={options}
            />
          ) : null}
        </View>

        {progress.total > 0 && !alone ? (
          <View aria-hidden>
            <ProportionBar animated ratio={progress.done / progress.total} />
          </View>
        ) : null}

        {visible.length > 0 ? (
          <View role="list" aria-label={`Items of ${list.title}`}>
            {rows.map((item, index) => (
              <ChecklistItemRow
                key={item.id}
                item={item}
                assignee={item.assigneeUserId ? assigneeName(item.assigneeUserId) : null}
                menuOpen={menu === targets.item(item.id)}
                busy={writing.has(targets.item(item.id))}
                disabled={disabled}
                canUp={!ordering && index > 0}
                canDown={!ordering && index < visible.length - 1}
                onToggle={toggle}
                onMenu={itemMenu}
                onEdit={edit}
                onDelete={remove}
                onMove={move}
                onVanish={itemVanished}
                register={register}
              />
            ))}
          </View>
        ) : null}
        {hidden > 0 ? (
          <Text variant="caption" color="muted">
            {`${hidden} completed ${hidden === 1 ? 'item' : 'items'} hidden`}
          </Text>
        ) : null}

        <QuickAddItem
          listTitle={list.title}
          limit={newItemLimit(list, tripTotal)}
          pending={writing.has(targets.add(list.id))}
          disabled={disabled}
          onAdd={(title) => actions.onAdd(list, title)}
        />
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  content: { gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  title: { flex: 1, minWidth: 0, paddingTop: spacing.xs, paddingLeft: spacing.xs },
});
