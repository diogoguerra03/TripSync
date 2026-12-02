/**
 * The server's rules for checklists, for screen tests (`ChecklistService` and its tests are the
 * authority). It keeps the stand-in from allowing what the server would refuse: versions, exact
 * orders, assignable members, limits, who may delete.
 */
import type { ChecklistDto, ChecklistItemDto } from '@/api/checklists';
import { ApiError } from '@/api/client';
import type { MemberDto } from '@/api/collaboration';

export const http = (status: number, code?: string) => new ApiError('http', status, 'x', { code });

/** As the server stores a one-line title. */
const line = (value: string) => value.replace(/\p{Zs}/gu, ' ').trim();

export const member = (userId: string, displayName: string, owner = false): MemberDto => ({
  userId,
  displayName,
  role: owner ? 'OWNER' : 'MEMBER',
  joinedAt: '2026-01-01T00:00:00Z',
});

export const item = (
  id: string,
  title: string,
  extra: Partial<ChecklistItemDto> = {},
): ChecklistItemDto => ({
  id,
  title,
  assigneeUserId: null,
  completed: false,
  completedAt: null,
  version: 0,
  ...extra,
});

type Stored = Omit<ChecklistDto, 'canDelete'> & { creator: string };

export function checklist(
  id: string,
  title: string,
  items: ChecklistItemDto[] = [],
  creator = 'user-1',
): Stored {
  return { id, title, version: 0, items, creator };
}

export function checklistServer() {
  let next = 0;
  const state = {
    lists: [] as Stored[],
    members: [] as MemberDto[],
    gone: false,
  };

  const reach = (user: string) => {
    if (state.gone || !state.members.some((m) => m.userId === user)) throw http(404);
  };
  const listOf = (listId: string) => {
    const found = state.lists.find((l) => l.id === listId);
    if (!found) throw http(404, 'checklist_not_found');
    return found;
  };
  const itemOf = (list: Stored, itemId: string) => {
    const found = list.items.find((i) => i.id === itemId);
    if (!found) throw http(404, 'checklist_item_not_found');
    return found;
  };
  const assignable = (userId: string | null | undefined) => {
    if (userId && !state.members.some((m) => m.userId === userId)) {
      throw http(409, 'assignee_not_member');
    }
  };
  const owns = (user: string) => state.members.some((m) => m.userId === user && m.role === 'OWNER');
  const total = () => state.lists.reduce((sum, l) => sum + l.items.length, 0);
  /** What an answer carries: copies, so that the cache never shares the server's objects. */
  const answer = (list: Stored, user: string): ChecklistDto => ({
    id: list.id,
    title: list.title,
    version: list.version,
    canDelete: owns(user) || list.creator === user,
    items: list.items.map((i) => ({ ...i })),
  });
  const exactly = <T extends { id: string }>(current: T[], ids: string[], code: string) => {
    if (current.length !== ids.length || !current.every((v) => ids.includes(v.id))) {
      throw http(409, code);
    }
    return ids.map((id) => current.find((v) => v.id === id)!);
  };

  return {
    state,
    list(user: string) {
      reach(user);
      return state.lists.map((l) => answer(l, user));
    },
    create(user: string, input: { title: string; items?: { title: string }[] }) {
      reach(user);
      const items = input.items ?? [];
      if (state.lists.length >= 20) throw http(409, 'checklist_limit_reached');
      if (total() + items.length > 500) throw http(409, 'checklist_item_limit_reached');
      const made = checklist(
        `list-${++next}`,
        line(input.title),
        items.map((i) => item(`item-${++next}`, line(i.title))),
        user,
      );
      state.lists.push(made);
      return answer(made, user);
    },
    rename(user: string, listId: string, input: { version: number; title: string }) {
      reach(user);
      const list = listOf(listId);
      if (list.version !== input.version) throw http(409, 'checklist_changed');
      if (list.title !== line(input.title)) {
        list.title = line(input.title);
        list.version++;
      }
      return answer(list, user);
    },
    remove(user: string, listId: string) {
      reach(user);
      const list = listOf(listId);
      if (!owns(user) && list.creator !== user) throw http(403);
      state.lists = state.lists.filter((l) => l !== list);
    },
    order(user: string, ids: string[]) {
      reach(user);
      state.lists = exactly(state.lists, ids, 'checklists_changed');
    },
    addItem(
      user: string,
      listId: string,
      input: { title: string; assigneeUserId?: string | null },
    ) {
      reach(user);
      const list = listOf(listId);
      assignable(input.assigneeUserId);
      if (list.items.length >= 100 || total() >= 500)
        throw http(409, 'checklist_item_limit_reached');
      const made = item(`item-${++next}`, line(input.title), {
        assigneeUserId: input.assigneeUserId ?? null,
      });
      list.items.push(made);
      return { ...made };
    },
    updateItem(
      user: string,
      listId: string,
      itemId: string,
      input: { version: number; title?: string; assigneeUserId?: string | null },
    ) {
      reach(user);
      const found = itemOf(listOf(listId), itemId);
      if (found.version !== input.version) throw http(409, 'checklist_item_changed');
      if ('assigneeUserId' in input) assignable(input.assigneeUserId);
      const title = input.title === undefined ? found.title : line(input.title);
      const assignee =
        'assigneeUserId' in input ? (input.assigneeUserId ?? null) : found.assigneeUserId;
      if (title !== found.title || assignee !== found.assigneeUserId) {
        found.title = title;
        found.assigneeUserId = assignee;
        found.version++;
      }
      return { ...found };
    },
    complete(user: string, listId: string, itemId: string, completed: boolean) {
      reach(user);
      const found = itemOf(listOf(listId), itemId);
      found.completed = completed;
      found.completedAt = completed ? (found.completedAt ?? '2026-12-01T10:00:00Z') : null;
      return { ...found };
    },
    removeItem(user: string, listId: string, itemId: string) {
      reach(user);
      const list = listOf(listId);
      itemOf(list, itemId);
      list.items = list.items.filter((i) => i.id !== itemId);
    },
    orderItems(user: string, listId: string, ids: string[]) {
      reach(user);
      const list = listOf(listId);
      list.items = exactly(list.items, ids, 'checklist_items_changed');
    },
    /** Leaving or removal: their items are unassigned and their versions move (V15). */
    depart(userId: string) {
      state.members = state.members.filter((m) => m.userId !== userId);
      for (const list of state.lists) {
        for (const found of list.items) {
          if (found.assigneeUserId === userId) {
            found.assigneeUserId = null;
            found.version++;
          }
        }
      }
    },
  };
}
