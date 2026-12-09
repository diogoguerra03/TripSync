import { router } from 'expo-router';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import { StyleSheet, View } from 'react-native';

import type { ChecklistDto } from '@/api/checklists';
import { TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useAlert, useToast } from '@/components/feedback';
import { ToastInternalContext } from '@/components/feedback/toastContext';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { LoadError } from '@/components/LoadError';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { useAuth } from '@/features/auth/AuthProvider';
import { ProportionBar } from '@/features/expenses/ProportionBar';
import { useProgressive } from '@/features/expenses/useProgressive';
import { memberName } from '@/features/members/memberName';
import { useMembers } from '@/features/members/useMembers';
import { colors, spacing } from '@/theme';

import { Checkbox } from './Checkbox';
import { targets } from './checklistCache';
import { ChecklistCard, type ChecklistActions } from './ChecklistCard';
import { editItemHref, newChecklistHref, renameChecklistHref } from './hrefs';
import { unmeasured } from '@/features/trips/TripGrid';

import { moveWithin, overallProgress, progressLabel } from './logic';
import {
  DELETE_UNCERTAIN,
  describeChecklistError,
  ITEM_ADD_UNCERTAIN,
  ORDER_UNCERTAIN,
  TOGGLE_UNCERTAIN,
} from './messages';
import { useChecklists } from './useChecklists';
import { useChecklistWrites, type Outcome } from './useChecklistWrites';
import { focusNode, restoreFocus } from './vanishingFocus';

/** The width of the section itself from which the cards are shown in two columns. */
export const TWO_COLUMNS_MIN_WIDTH = 640;

type Props = {
  tripId: string;
  /** The section is the one being looked at: only then is the server asked. */
  active: boolean;
  /** The trip itself is busy (being deleted or left). */
  disabled: boolean;
};

function safely(action: () => unknown) {
  try {
    action();
  } catch {
    // A toast or an announcement is a courtesy.
  }
}

/** The checklists of a trip. Everything typed or chosen here belongs to one account. */
export function ChecklistsSection(props: Props) {
  const userId = useAuth().user?.id ?? null;
  return <Checklists key={`${userId}:${props.tripId}`} userId={userId} {...props} />;
}

/**
 * The names behind the assignees. An id that is not among the members means one of the two reads is
 * older than the other (someone left, or joined): both are read again, once for each such id.
 */
function useAssigneeNames(
  tripId: string,
  userId: string | null,
  active: boolean,
  lists: ChecklistDto[] | undefined,
  refetchLists: () => void,
) {
  const members = useMembers(tripId, { enabled: active });
  const { data, refetch } = members;
  const unknown = data
    ? [
        ...new Set(
          (lists ?? [])
            .flatMap((list) => list.items)
            .map((item) => item.assigneeUserId)
            .filter((id): id is string => id !== null && !data.some((m) => m.userId === id)),
        ),
      ]
        .sort()
        .join(',')
    : '';
  const asked = useRef('');
  useEffect(() => {
    if (!active || !unknown || asked.current === unknown) return;
    asked.current = unknown;
    void refetch();
    refetchLists();
  }, [active, unknown, refetch, refetchLists]);

  // The same function until the members change: the cards that use it are memoised.
  return useCallback(
    (assigneeId: string) => {
      const member = data?.find((m) => m.userId === assigneeId);
      if (!member) return 'Assigned member';
      return assigneeId === userId ? `${memberName(member)} (you)` : memberName(member);
    },
    [data, userId],
  );
}

const ACTION_NAMES: (keyof ChecklistActions)[] = [
  'onToggle',
  'onAdd',
  'onEditItem',
  'onDeleteItem',
  'onMoveItem',
  'onRename',
  'onDelete',
  'onMove',
  'onVanish',
];

const NOTHING_BUSY: ReadonlySet<string> = new Set();

/** The targets a card cares about: its own list and items. Another card's write is not its news. */
function busyFor(list: ChecklistDto, busy: ReadonlySet<string>) {
  if (busy.size === 0) return NOTHING_BUSY;
  const own = new Set<string>([
    targets.list(list.id),
    targets.add(list.id),
    targets.itemOrder(list.id),
  ]);
  for (const item of list.items) own.add(targets.item(item.id));
  for (const target of busy) if (own.has(target)) return busy;
  return NOTHING_BUSY;
}

/** The open menu, if it is one of this card's: otherwise the card sees no menu at all. */
function menuFor(list: ChecklistDto, menu: string | null) {
  if (menu === null) return null;
  if (menu === targets.list(list.id)) return menu;
  return list.items.some((item) => menu === targets.item(item.id)) ? menu : null;
}

function Checklists({ tripId, userId, active, disabled }: Props & { userId: string | null }) {
  const toast = useToast();
  const { confirm } = useAlert();
  const say = useContext(ToastInternalContext)?.announce;
  const result = useChecklists(tripId, { enabled: active });
  const writes = useChecklistWrites(tripId);
  const lists = result.checklists;
  const assigneeName = useAssigneeNames(tripId, userId, active, lists, result.refetch);
  const [notice, setNotice] = useState<string | null>(null);
  const [hideCompleted, setHideCompleted] = useState(false);
  const [width, setWidth] = useState(0);
  const [menu, setMenu] = useState<string | null>(null);
  // A menu floats above the page: it closes when the section is not the one looked at, when the
  // trip gets busy, and when what it is about starts saving.
  if (menu !== null && (!active || disabled || writes.busy.has(menu))) setMenu(null);

  const confirming = useRef(false);
  const newButton = useRef<ComponentRef<typeof View>>(null);
  const refreshButton = useRef<ComponentRef<typeof View>>(null);
  const looking = useRef(active);
  useEffect(() => {
    looking.current = active;
    return () => {
      looking.current = false;
    };
  }, [active]);

  const announce = (message: string) => safely(() => say?.('polite', message));

  /** A problem stays on the page, and is also a toast: what was acted on may be far from the top. */
  function problem(title: string, message: string) {
    setNotice(message);
    safely(() => toast.error(title, { description: message, id: `checklists:${tripId}` }));
  }

  /** What every write but a creation says when it does not end well. */
  function report<T>(title: string, outcome: Outcome<T>, uncertain: string) {
    if (outcome.kind === 'uncertain') problem(title, uncertain);
    else if (outcome.kind === 'failed' || outcome.kind === 'missing') {
      problem(title, describeChecklistError(outcome.error));
    }
    // `unavailable` shows the trip as not found; `ignored` has nobody to tell.
  }

  const actionsNow: ChecklistActions = {
    onToggle: async (list, item) => {
      setNotice(null);
      const completed = !item.completed;
      const outcome = await writes.setCompletion(list.id, item.id, completed);
      if (outcome.kind === 'done') {
        // A screen reader says a box that changed by itself; not one that is gone.
        if (completed && hideCompleted) announce(`${item.title} completed and hidden`);
        return;
      }
      if (outcome.kind === 'uncertain') {
        const now = outcome.latest
          ?.find((l) => l.id === list.id)
          ?.items.find((i) => i.id === item.id);
        if (now?.completed === completed) return;
      }
      report('Item not updated', outcome, TOGGLE_UNCERTAIN);
    },

    onAdd: async (list, title) => {
      setNotice(null);
      const outcome = await writes.addItem(list.id, { title });
      const refusal =
        outcome.kind === 'uncertain'
          ? ITEM_ADD_UNCERTAIN
          : outcome.kind === 'failed' || outcome.kind === 'missing'
            ? describeChecklistError(outcome.error)
            : null;
      if (outcome.kind === 'done') {
        announce(`${title} added to ${list.title}`);
        return { kind: 'added' };
      }
      if (refusal === null) return undefined;
      // Nobody is looking at the field any more: say it where they are.
      if (!looking.current || outcome.kind === 'missing') problem('Item not added', refusal);
      return { kind: outcome.kind === 'uncertain' ? 'uncertain' : 'refused', error: refusal };
    },

    onEditItem: (list, item) => router.push(editItemHref(tripId, list.id, item.id)),
    onRename: (list) => router.push(renameChecklistHref(tripId, list.id)),

    onDeleteItem: async (list, item) => {
      if (confirming.current) return;
      confirming.current = true;
      let yes = false;
      try {
        yes = await confirm({
          variant: 'danger',
          title: 'Delete this item?',
          description: `"${item.title}" will be removed from ${list.title} for everyone.`,
          confirmLabel: 'Delete item',
          cancelLabel: 'Keep item',
          defaultFocus: 'cancel',
        });
      } finally {
        confirming.current = false;
      }
      if (!yes) return;
      setNotice(null);
      const outcome = await writes.deleteItem(list.id, item.id);
      if (outcome.kind === 'done' || outcome.kind === 'missing') {
        announce(`${item.title} deleted`);
        return;
      }
      if (outcome.kind === 'uncertain' && outcome.latest) {
        const there = outcome.latest.some((l) => l.items.some((i) => i.id === item.id));
        if (!there) return;
      }
      report('Item not deleted', outcome, DELETE_UNCERTAIN);
    },

    onDelete: async (list) => {
      if (confirming.current) return;
      confirming.current = true;
      let yes = false;
      try {
        const count = list.items.length;
        yes = await confirm({
          variant: 'danger',
          title: 'Delete this checklist?',
          description: `"${list.title}"${
            count === 0 ? '' : ` and its ${count} ${count === 1 ? 'item' : 'items'}`
          } will be deleted for everyone.`,
          confirmLabel: 'Delete checklist',
          cancelLabel: 'Keep checklist',
          defaultFocus: 'cancel',
        });
      } finally {
        confirming.current = false;
      }
      if (!yes) return;
      setNotice(null);
      const outcome = await writes.deleteList(list.id);
      if (outcome.kind === 'done' || outcome.kind === 'missing') {
        safely(() => toast.success('Checklist deleted', { description: list.title }));
        return;
      }
      if (outcome.kind === 'uncertain' && outcome.latest) {
        if (!outcome.latest.some((l) => l.id === list.id)) return;
      }
      report('Checklist not deleted', outcome, DELETE_UNCERTAIN);
    },

    onMoveItem: async (list, item, step, visible, trigger) => {
      const ids = moveWithin(
        list.items.map((i) => i.id),
        visible,
        item.id,
        step,
      );
      if (!ids) return;
      setNotice(null);
      const outcome = await writes.reorderItems(list.id, ids);
      // Moving a row in the page can drop the focus that was on it.
      requestAnimationFrame(() => restoreFocus(trigger.current));
      if (outcome.kind === 'done') {
        announce(`${item.title} moved ${step < 0 ? 'up' : 'down'}`);
        return;
      }
      if (outcome.kind === 'uncertain') {
        const now = outcome.latest?.find((l) => l.id === list.id)?.items.map((i) => i.id);
        if (now?.join() === ids.join()) return;
      }
      report('Order not saved', outcome, ORDER_UNCERTAIN);
    },

    onMove: async (list, step, node) => {
      const all = (lists ?? []).map((l) => l.id);
      const ids = moveWithin(all, all, list.id, step);
      if (!ids) return;
      setNotice(null);
      const outcome = await writes.reorderLists(ids);
      requestAnimationFrame(() => restoreFocus(node));
      if (outcome.kind === 'done') {
        announce(`${list.title} moved ${step < 0 ? 'earlier' : 'later'}`);
        return;
      }
      if (outcome.kind === 'uncertain') {
        if (outcome.latest?.map((l) => l.id).join() === ids.join()) return;
      }
      report('Order not saved', outcome, ORDER_UNCERTAIN);
    },

    // The last list takes "New checklist" with it: Refresh is what stays then.
    onVanish: () =>
      void focusNode((lists?.length ?? 0) > 1 ? newButton.current : refreshButton.current),
  };
  // The cards are memoised: they get functions that never change and always run the latest ones.
  const latest = useRef(actionsNow);
  useLayoutEffect(() => {
    latest.current = actionsNow;
  });
  const actions = useMemo(() => {
    const stable: Record<string, unknown> = {};
    for (const key of ACTION_NAMES) {
      stable[key] = (...args: unknown[]) =>
        (latest.current[key] as (...a: unknown[]) => unknown)(...args);
    }
    return stable as ChecklistActions;
  }, []);

  // Up to 500 rows: mounted a batch at a time, in order, so that no single turn holds the page.
  const rows = (lists ?? []).map(
    (list) => (hideCompleted ? list.items.filter((i) => !i.completed) : list.items).length,
  );
  const mounted = useProgressive(rows.reduce((sum, n) => sum + n, 0));
  // Rows before each card, to know how many of its own are mounted so far.
  const before = rows.map((_, i) => rows.slice(0, i).reduce((a, n) => a + n, 0));

  if (result.unavailable) {
    return <EmptyState title="Trip not found" description={TRIP_UNAVAILABLE_MESSAGE} />;
  }
  if (!lists) {
    return result.failed ? (
      <LoadError
        title="Could not load the checklists"
        description="Check your connection and try again."
        onRetry={result.refetch}
      />
    ) : (
      <EmptyState loading title="Loading checklists" />
    );
  }

  const progress = overallProgress(lists);
  // One list is one readable column, not half of a grid; two or more share the width.
  const alone = lists.length === 1;
  const columns = !alone && width >= TWO_COLUMNS_MIN_WIDTH ? 2 : 1;
  const cardWidth = columns === 2 ? (width - spacing.md) / 2 : undefined;
  const ordering = writes.busy.has(targets.order);
  const add = () => router.push(newChecklistHref(tripId));
  /** Reads again; what an earlier action said is old news then. */
  function refresh() {
    setNotice(null);
    // "Try again" goes with its banner: the focus moves to what stays.
    focusNode(refreshButton.current);
    result.refetch();
  }

  return (
    // The outer view is measured (the width decides the columns); a single list's header, progress
    // and card share one readable column, so the header's actions line up with the card's edge.
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <View style={[styles.section, alone && styles.single]}>
        <SectionHeader
          title="Checklists"
          detail={lists.length > 0 ? progressLabel(progress) : null}
          action={
            <View style={styles.headerActions}>
              <IconButton
                ref={refreshButton}
                icon="refresh"
                label="Refresh checklists"
                loading={result.isRefreshing}
                disabled={disabled}
                onPress={refresh}
              />
              {/* With nothing yet, the empty state below holds the one way to add. */}
              {lists.length > 0 ? (
                <Button ref={newButton} label="New checklist" disabled={disabled} onPress={add} />
              ) : null}
            </View>
          }
        />
        {progress.total > 0 ? (
          <View aria-hidden>
            <ProportionBar animated ratio={progress.done / progress.total} />
          </View>
        ) : null}
        {result.refreshFailed ? (
          <Banner
            tone="error"
            message="Showing saved checklists. We couldn't refresh them."
            action={<Button label="Try again" variant="secondary" onPress={refresh} />}
          />
        ) : null}
        {notice ? <Banner tone="error" message={notice} /> : null}

        {lists.length === 0 ? (
          <EmptyState
            title="No checklists yet"
            description="Keep track of what to pack and what to do before you leave. Start blank or from a template."
            icon={<Icon name="checkbox-outline" color={colors.primary} size={32} />}
            action={
              <Button label="Create your first checklist" disabled={disabled} onPress={add} />
            }
          />
        ) : (
          <>
            {progress.total > 0 ? (
              <View style={styles.toggle}>
                <Checkbox
                  label="Hide completed items"
                  checked={hideCompleted}
                  onToggle={() => setHideCompleted((now) => !now)}
                >
                  <Text variant="label">Hide completed items</Text>
                </Checkbox>
              </View>
            ) : null}
            {/* Two or more lists are hidden until the section has been measured: the one re-flow
              into two columns is then not a visible layout shift (as My Trips' grid). */}
            <View style={[styles.grid, !alone && width === 0 && unmeasured]}>
              {lists.map((list, index) => (
                <View
                  key={list.id}
                  style={
                    cardWidth !== undefined
                      ? { width: cardWidth }
                      : alone
                        ? styles.single
                        : styles.full
                  }
                >
                  <ChecklistCard
                    {...actions}
                    list={list}
                    canEarlier={!ordering && index > 0}
                    canLater={!ordering && index < lists.length - 1}
                    hideCompleted={hideCompleted}
                    assigneeName={assigneeName}
                    menu={menuFor(list, menu)}
                    onMenu={setMenu}
                    writing={busyFor(list, writes.busy)}
                    disabled={disabled}
                    tripTotal={progress.total}
                    alone={alone}
                    rowLimit={Math.min(rows[index], Math.max(0, mounted - before[index]))}
                  />
                </View>
              ))}
            </View>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // As wide as its words, so that the rest of the line is not a target.
  toggle: { flexDirection: 'row', alignSelf: 'flex-start', paddingRight: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: spacing.md },
  full: { width: '100%' },
  single: { width: '100%', maxWidth: 720 },
});
