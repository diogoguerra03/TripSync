/**
 * The rules of putting activities in order by hand, with no screen in them. A group is the untimed
 * activities of one day (or the unscheduled ones), in their order. Only planned ones can be moved;
 * the others (completed, cancelled) keep the place they have in the group, and what is moved goes
 * among the places of the planned ones. Timed activities are not part of a group at all.
 */

export type Slot = { id: string; movable: boolean };

/** Whether an activity can be moved by hand: planned, and with no time. */
export const isMovable = (activity: { status: string; startTime: string | null }) =>
  activity.status === 'PLANNED' && !activity.startTime;

/**
 * The whole group in its new order: `movedId` takes the place that has `among` other movable ones
 * before it. Places of rows that cannot move are left as they are.
 */
export function withMoved(group: readonly Slot[], movedId: string, among: number): string[] {
  const others = group.filter((s) => s.movable && s.id !== movedId).map((s) => s.id);
  const at = Math.max(0, Math.min(among, others.length));
  const sequence = [...others.slice(0, at), movedId, ...others.slice(at)];
  let next = 0;
  return group.map((slot) => (slot.movable ? sequence[next++] : slot.id));
}

/** How many of the other movable rows lie before a dragged row whose middle is at `centre`. */
export function amongBefore(
  centre: number,
  others: readonly { id: string; centre: number }[],
): number {
  return others.filter((o) => o.centre < centre).length;
}

/** `among` for a step of one place up or down among the movable rows; null when there is none. */
export function stepAmong(group: readonly Slot[], movedId: string, step: -1 | 1): number | null {
  const movable = group.filter((s) => s.movable).map((s) => s.id);
  const from = movable.indexOf(movedId);
  const to = from + step;
  return from < 0 || to < 0 || to >= movable.length ? null : to;
}

/** Where the moved row stands among the movable ones, counted from one, and how many there are. */
export function placeAmong(group: readonly Slot[], movedId: string) {
  const movable = group.filter((s) => s.movable).map((s) => s.id);
  return { place: movable.indexOf(movedId) + 1, of: movable.length };
}

export const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * Where each row starts when the rows are laid one under the other in `order`, as high as the first
 * of `base` starts now and `gap` apart.
 */
export function layoutOf(
  order: readonly string[],
  heights: Readonly<Record<string, number>>,
  top: number,
  gap: number,
): Record<string, number> {
  const y: Record<string, number> = {};
  let at = top;
  for (const id of order) {
    y[id] = at;
    at += (heights[id] ?? 0) + gap;
  }
  return y;
}

/**
 * The order the activities are shown in while a saved one is on its way: the group's positions
 * follow `ids`, everything else is left alone.
 */
export function overlayOrder<T extends { id: string; position: number }>(
  activities: readonly T[],
  ids: readonly string[],
): T[] {
  return activities.map((a) => {
    const position = ids.indexOf(a.id);
    return position < 0 ? a : { ...a, position };
  });
}
