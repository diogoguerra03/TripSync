import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Animated,
  Dimensions,
  PanResponder,
  Platform,
  StyleSheet,
  View,
  type KeyDownEvent,
  type PanResponderInstance,
  type ViewStyle,
} from 'react-native';

import { ToastInternalContext } from '@/components/feedback/toastContext';
import { usePageScroll } from '@/components/pageScroll';
import { colors, focusRing, MIN_TOUCH, radii, shadows, spacing, useReducedMotion } from '@/theme';

import { amongBefore, layoutOf, placeAmong, sameOrder, stepAmong, withMoved } from './dragOrder';

export type ReorderRow = {
  id: string;
  /** Planned and untimed: the only rows that can be moved. */
  movable: boolean;
  /** What the row is called, for the handle and what is announced. */
  label: string;
};

type Props = {
  label: string;
  /** The whole group, in its order. */
  rows: readonly ReorderRow[];
  /** An order is being saved, or the trip cannot be changed. */
  disabled: boolean;
  /**
   * The group in the order it was dropped in. Called once per drop that changed the order, never
   * while moving. Returns whether it was taken: a refusal puts everything back.
   */
  onCommit: (ids: string[], movedId: string) => boolean;
  /** Called when a row is picked up, to close what is open. */
  onLift?: () => void;
  /** The row's content; `handle` is its drag handle, or null when it cannot be moved. */
  renderRow: (id: string, handle: ReactNode) => ReactNode;
};

const GAP = spacing.sm;
/** How close to the top or bottom of the window a drag starts to scroll the page, and how fast. */
const EDGE = 96;
const MAX_STEP = 18;
const SETTLE_MS = 140;
const SHIFT_MS = 160;

type Drag = {
  id: string;
  mode: 'pointer' | 'keyboard';
  /** The signature of the rows when it began: a change of them (someone else's edit) ends it. */
  key: string;
  startScroll: number;
  dy: number;
  pageY: number;
  among: number;
  order: string[];
};

const web = Platform.OS === 'web';
/** react-native-web keeps these; React Native's own types do not know them. */
const noGesture = {
  touchAction: 'none',
  userSelect: 'none',
  cursor: 'grab',
} as unknown as ViewStyle;
const grabbing = { cursor: 'grabbing' } as unknown as ViewStyle;

/** No text is selected while a row is dragged (web); returns what puts that back. */
function holdTextSelection(): () => void {
  if (!web || typeof document === 'undefined') return () => {};
  const previous = document.body.style.userSelect;
  document.body.style.userSelect = 'none';
  return () => {
    document.body.style.userSelect = previous;
  };
}

/**
 * A list whose movable rows can be put in another order by their drag handle: a pointer or a finger
 * on the handle drags the row, the rows around it move aside, the page scrolls when the row nears an
 * edge, and one drop sends one order. A handle also works from the keyboard (Space lifts, the
 * arrows move, Space drops, Escape gives up) and to a screen reader (move up / move down actions).
 * Only the handle takes the gesture: the rest of a row, and the page, scroll and press as usual.
 */
export function ReorderableList({ label, rows, disabled, onCommit, onLift, renderRow }: Props) {
  const reduced = useReducedMotion();
  const pageScroll = usePageScroll();
  const announce = useContext(ToastInternalContext)?.announce;
  const movableCount = rows.filter((r) => r.movable).length;
  const canMove = movableCount >= 2;

  // Only heights are kept: react-native-web reports a layout when a size changes, not a position, so
  // where a row starts is worked out from the heights and the gaps, in the order of the rows.
  const heightsOf = useRef(new Map<string, number>());
  const values = useRef(new Map<string, Animated.Value>());
  // Each row makes its own animated offset and registers it here (see `Row`).
  const valueOf = useCallback((id: string) => {
    let value = values.current.get(id);
    if (!value) {
      value = new Animated.Value(0);
      values.current.set(id, value);
    }
    return value;
  }, []);
  const register = useCallback((id: string, value: Animated.Value | null) => {
    if (value) values.current.set(id, value);
    else values.current.delete(id);
  }, []);
  const measured = useCallback((id: string, height: number) => {
    heightsOf.current.set(id, height);
  }, []);
  const [lifted, setLifted] = useState<{ id: string; mode: 'pointer' | 'keyboard' } | null>(null);
  const drag = useRef<Drag | null>(null);
  const settling = useRef(false);
  const resetAfterCommit = useRef(false);

  const key = useMemo(() => rows.map((r) => `${r.id}${r.movable ? '+' : '-'}`).join(','), [rows]);
  const latest = useRef({ rows, key, disabled, onCommit, onLift, reduced, label, announce });
  useLayoutEffect(() => {
    latest.current = { rows, key, disabled, onCommit, onLift, reduced, label, announce };
  });

  const slots = (r: readonly ReorderRow[]) => r.map((x) => ({ id: x.id, movable: x.movable }));
  const nameOf = (id: string) => latest.current.rows.find((r) => r.id === id)?.label ?? '';

  const moveTo = useCallback(
    (id: string, to: number, instant = false) => {
      const value = valueOf(id);
      if (instant || latest.current.reduced) {
        value.stopAnimation();
        value.setValue(to);
      } else {
        Animated.timing(value, { toValue: to, duration: SHIFT_MS, useNativeDriver: false }).start();
      }
    },
    [valueOf],
  );

  const settleAll = useCallback(
    (instant: boolean) => {
      for (const row of latest.current.rows) moveTo(row.id, 0, instant);
    },
    [moveTo],
  );

  /** Where each row starts now, and how tall it is. */
  const geometry = useCallback(() => {
    const { rows: all } = latest.current;
    const heights: Record<string, number> = {};
    for (const r of all) heights[r.id] = heightsOf.current.get(r.id) ?? 0;
    return {
      heights,
      ys: layoutOf(
        all.map((r) => r.id),
        heights,
        0,
        GAP,
      ),
    };
  }, []);

  /** Lays the rows out for the dragged one at `among`, the others stepping aside. */
  const arrange = useCallback(
    (state: Drag) => {
      const { rows: all } = latest.current;
      const { heights, ys } = geometry();
      const order = withMoved(slots(all), state.id, state.among);
      state.order = order;
      const target = layoutOf(order, heights, 0, GAP);
      for (const r of all) {
        if (r.id === state.id) continue;
        moveTo(r.id, (target[r.id] ?? 0) - (ys[r.id] ?? 0));
      }
      return target;
    },
    [geometry, moveTo],
  );

  /** Where the dragged row's middle is, and so how many movable rows lie above it. */
  const follow = useCallback(
    (state: Drag) => {
      const { rows: all } = latest.current;
      const { heights, ys } = geometry();
      const ownY = ys[state.id] ?? 0;
      const ownHeight = heights[state.id] ?? 0;
      const scrolled = (pageScroll?.offset() ?? 0) - state.startScroll;
      const lastId = all[all.length - 1]?.id ?? '';
      const highest = (ys[lastId] ?? 0) + (heights[lastId] ?? 0) - ownHeight;
      // The row stays inside the list while it is being dragged.
      const dy = Math.max(-ownY, Math.min(highest - ownY, state.dy + scrolled));
      const centre = ownY + ownHeight / 2 + dy;
      const others = all
        .filter((r) => r.movable && r.id !== state.id)
        .map((r) => ({ id: r.id, centre: (ys[r.id] ?? 0) + (heights[r.id] ?? 0) / 2 }));
      state.among = amongBefore(centre, others);
      arrange(state);
      valueOf(state.id).setValue(dy);
    },
    [arrange, geometry, pageScroll, valueOf],
  );

  const say = (text: string) => latest.current.announce?.('assertive', text);

  const stopSelecting = useRef<(() => void) | null>(null);
  const releaseSelection = () => {
    stopSelecting.current?.();
    stopSelecting.current = null;
  };

  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopScrolling = () => {
    if (timer.current !== null) clearInterval(timer.current);
    timer.current = null;
  };
  const scrollNearEdges = () => {
    const state = drag.current;
    if (!state || state.mode !== 'pointer' || !pageScroll) return;
    const height = Dimensions.get('window').height;
    let step = 0;
    if (state.pageY < EDGE) step = -MAX_STEP * Math.min(1, (EDGE - state.pageY) / EDGE);
    else if (state.pageY > height - EDGE) {
      step = MAX_STEP * Math.min(1, (state.pageY - (height - EDGE)) / EDGE);
    }
    if (step === 0) return;
    pageScroll.scrollBy(step);
    follow(state);
  };

  const begin = (id: string, mode: 'pointer' | 'keyboard', pageY = 0): boolean => {
    const now = latest.current;
    const row = now.rows.find((r) => r.id === id);
    if (drag.current || settling.current || now.disabled || !row?.movable) return false;
    const group = slots(now.rows);
    const place = placeAmong(group, id);
    drag.current = {
      id,
      mode,
      key: now.key,
      startScroll: pageScroll?.offset() ?? 0,
      dy: 0,
      pageY,
      among: place.place - 1,
      order: now.rows.map((r) => r.id),
    };
    now.onLift?.();
    setLifted({ id, mode });
    if (mode === 'pointer') {
      releaseSelection();
      stopSelecting.current = holdTextSelection();
      stopScrolling();
      timer.current = setInterval(scrollNearEdges, 16);
    }
    return true;
  };

  const finish = (drop: boolean) => {
    const state = drag.current;
    if (!state) return;
    stopScrolling();
    releaseSelection();
    const now = latest.current;
    const base = now.rows.map((r) => r.id);
    const changed = drop && !sameOrder(state.order, base);
    if (!changed) {
      drag.current = null;
      setLifted(null);
      settleAll(false);
      if (state.mode === 'keyboard') say(drop ? 'Dropped in the same place' : 'Moving cancelled');
      return;
    }
    // The row slides into its place, and then the order is sent once.
    settling.current = true;
    const target = arrange(state);
    const own = geometry().ys[state.id] ?? 0;
    const send = (result?: { finished: boolean }) => {
      // A drag that was cancelled while it settled (the rows changed, the list went) sends nothing.
      if (result?.finished === false || drag.current !== state) return;
      settling.current = false;
      drag.current = null;
      resetAfterCommit.current = true;
      setLifted(null);
      const taken = now.onCommit(state.order, state.id);
      if (!taken) {
        resetAfterCommit.current = false;
        settleAll(false);
        return;
      }
      // Taken, but if the rows do not change (the save never started), nothing may stay displaced.
      clearTimeout(fallback.current ?? undefined);
      fallback.current = setTimeout(() => {
        if (!resetAfterCommit.current) return;
        resetAfterCommit.current = false;
        settleAll(true);
      }, 400);
    };
    const value = valueOf(state.id);
    if (now.reduced || state.mode === 'keyboard') {
      value.setValue((target[state.id] ?? own) - own);
      send();
    } else {
      Animated.timing(value, {
        toValue: (target[state.id] ?? own) - own,
        duration: SETTLE_MS,
        useNativeDriver: false,
      }).start(send);
    }
    if (state.mode === 'keyboard') {
      const place = placeAmong(slots(now.rows), state.id);
      say(`Dropped. ${nameOf(state.id)}, position ${state.among + 1} of ${place.of}.`);
    }
  };

  /** Ends a drag without sending anything. */
  const abort = () => {
    const was = drag.current;
    if (was?.mode === 'keyboard') say('Moving cancelled: the list changed.');
    stopScrolling();
    releaseSelection();
    drag.current = null;
    settling.current = false;
    setLifted(null);
    settleAll(true);
  };

  // The rows changed (someone else's edit, a save): a drag in progress is over, and what the
  // transforms held is not valid any more.
  useLayoutEffect(() => {
    if (resetAfterCommit.current) {
      resetAfterCommit.current = false;
      settleAll(true);
      return;
    }
    if (drag.current && drag.current.key !== key) abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // The list cannot be changed any more (the trip is unavailable, an order is being saved).
  useLayoutEffect(() => {
    if (disabled && drag.current) abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  useEffect(
    () => () => {
      stopScrolling();
      releaseSelection();
      // Nothing is sent by a drag that is still settling when the list goes.
      drag.current = null;
      clearTimeout(fallback.current ?? undefined);
    },
    [],
  );

  const press = (id: string, step: -1 | 1) => {
    const now = latest.current;
    if (now.disabled || drag.current || settling.current) return;
    const group = slots(now.rows);
    const among = stepAmong(group, id, step);
    if (among === null) return;
    const order = withMoved(group, id, among);
    now.onLift?.();
    resetAfterCommit.current = true;
    if (!now.onCommit(order, id)) {
      resetAfterCommit.current = false;
      return;
    }
    // What a screen reader is told when the action is done; the toast then says how the save went.
    say(`Moved ${nameOf(id)} to position ${among + 1} of ${placeAmong(group, id).of}.`);
  };

  const handleFor = (row: ReorderRow): ReactNode =>
    row.movable && canMove ? (
      <DragHandle
        id={row.id}
        label={row.label}
        disabled={disabled}
        lifted={lifted?.id === row.id ? lifted.mode : null}
        begin={begin}
        move={(dy, pageY) => {
          const state = drag.current;
          if (!state || state.mode !== 'pointer') return;
          state.dy = dy;
          state.pageY = pageY;
          follow(state);
        }}
        end={(drop) => finish(drop)}
        nudge={(step) => {
          const state = drag.current;
          if (!state || state.mode !== 'keyboard') return;
          const group = slots(latest.current.rows);
          const next = state.among + step;
          if (next < 0 || next >= placeAmong(group, state.id).of) return;
          state.among = next;
          const target = arrange(state);
          const own = geometry().ys[state.id] ?? 0;
          valueOf(state.id).setValue((target[state.id] ?? own) - own);
          say(`Position ${next + 1} of ${placeAmong(group, state.id).of}.`);
          // The row has moved under the keyboard focus: keep it in view.
          if (web && typeof document !== 'undefined') {
            (document.activeElement as HTMLElement | null)?.scrollIntoView?.({
              block: 'nearest',
              behavior: latest.current.reduced ? 'auto' : 'smooth',
            });
          }
        }}
        announceLift={(id) => {
          const place = placeAmong(slots(latest.current.rows), id);
          say(
            `Picked up ${nameOf(id)}, position ${place.place} of ${place.of}. Use the up and down arrow keys to move it, Space to drop, Escape to cancel.`,
          );
        }}
        step={(step) => press(row.id, step)}
      />
    ) : canMove ? (
      <View style={styles.spacer} aria-hidden importantForAccessibility="no-hide-descendants" />
    ) : null;

  return (
    <View role="list" aria-label={label} accessibilityLabel={label} style={styles.list}>
      {rows.map((row) => {
        const isLifted = lifted?.id === row.id;
        return (
          <Row
            key={row.id}
            id={row.id}
            lifted={isLifted}
            frozen={lifted !== null && !isLifted}
            register={register}
            measured={measured}
          >
            {renderRow(row.id, handleFor(row))}
          </Row>
        );
      })}
    </View>
  );
}

type RowProps = {
  id: string;
  lifted: boolean;
  /** Another row is being dragged: this one takes no press. */
  frozen: boolean;
  register: (id: string, value: Animated.Value | null) => void;
  measured: (id: string, height: number) => void;
  children: ReactNode;
};

/** One row: it carries its own animated offset, which the list moves while a row is dragged. */
function Row({ id, lifted, frozen, register, measured, children }: RowProps) {
  const [offset] = useState(() => new Animated.Value(0));
  useLayoutEffect(() => {
    register(id, offset);
    return () => register(id, null);
  }, [id, offset, register]);
  return (
    <Animated.View
      onLayout={(event) => measured(id, event.nativeEvent.layout.height)}
      pointerEvents={frozen ? 'none' : 'auto'}
      style={[
        styles.row,
        { transform: [{ translateY: offset }] },
        lifted && styles.lifted,
        lifted && styles.raised,
      ]}
    >
      {children}
    </Animated.View>
  );
}

type HandleProps = {
  id: string;
  label: string;
  disabled: boolean;
  lifted: 'pointer' | 'keyboard' | null;
  begin: (id: string, mode: 'pointer' | 'keyboard', pageY?: number) => boolean;
  move: (dy: number, pageY: number) => void;
  end: (drop: boolean) => void;
  nudge: (step: -1 | 1) => void;
  announceLift: (id: string) => void;
  step: (step: -1 | 1) => void;
};

/** The grip of a row: a full 44 dp touch target, with a small grip drawn in it. */
function DragHandle({
  id,
  label,
  disabled,
  lifted,
  begin,
  move,
  end,
  nudge,
  announceLift,
  step,
}: HandleProps) {
  const latest = useRef({ id, disabled, begin, move, end });
  useLayoutEffect(() => {
    latest.current = { id, disabled, begin, move, end };
  });
  const [responder, setResponder] = useState<PanResponderInstance | null>(null);
  useEffect(() => {
    setResponder(
      PanResponder.create({
        onStartShouldSetPanResponder: () => !latest.current.disabled,
        onMoveShouldSetPanResponder: () => false,
        // The page must not take the gesture back while the row is being dragged.
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => true,
        onPanResponderGrant: (event) => {
          const { id: row, begin: start } = latest.current;
          start(row, 'pointer', event.nativeEvent.pageY);
        },
        onPanResponderMove: (_event, gesture) => latest.current.move(gesture.dy, gesture.moveY),
        onPanResponderRelease: () => latest.current.end(true),
        onPanResponderTerminate: () => latest.current.end(false),
      }),
    );
  }, []);
  const keyboard = lifted === 'keyboard';
  const [focused, setFocused] = useState(false);
  // A `View`, not a `Pressable`: a Pressable keeps the responder callbacks for itself, and the
  // handle's job is to take the gesture.
  return (
    <View
      accessible
      accessibilityRole="button"
      role="button"
      accessibilityLabel={`Reorder ${label}`}
      aria-label={`Reorder ${label}`}
      accessibilityHint="Drag to move. With a keyboard: Space to pick up, arrow keys to move, Space to drop."
      aria-roledescription="drag handle"
      aria-pressed={keyboard}
      aria-disabled={disabled}
      accessibilityState={{ disabled, selected: lifted !== null }}
      accessibilityActions={[
        { name: 'decrement', label: 'Move up' },
        { name: 'increment', label: 'Move down' },
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'decrement') step(-1);
        if (event.nativeEvent.actionName === 'increment') step(1);
      }}
      focusable={!disabled}
      tabIndex={disabled ? -1 : 0}
      onFocus={(event) => {
        // A ring for the keyboard, not for the mouse that has just picked the handle up.
        const node = event.target as unknown as { matches?: (query: string) => boolean };
        setFocused(!web || node.matches?.(':focus-visible') !== false);
      }}
      onBlur={() => {
        setFocused(false);
        if (keyboard) end(false);
      }}
      {...(web
        ? {
            onKeyDown: (event: KeyDownEvent) => {
              const pressed = event.nativeEvent?.key;
              if (disabled) return;
              // A held key repeats: it must not lift and then drop in one go.
              if ((event.nativeEvent as { repeat?: boolean } | undefined)?.repeat) {
                event.preventDefault?.();
                return;
              }
              if (!keyboard) {
                if (pressed !== ' ' && pressed !== 'Enter') return;
                event.preventDefault?.();
                if (begin(id, 'keyboard')) announceLift(id);
                return;
              }
              if (pressed === 'ArrowUp' || pressed === 'ArrowDown') {
                event.preventDefault?.();
                nudge(pressed === 'ArrowUp' ? -1 : 1);
              } else if (pressed === ' ' || pressed === 'Enter') {
                event.preventDefault?.();
                end(true);
              } else if (pressed === 'Escape') {
                // Gives up the move, not the dialog or the page around it.
                event.preventDefault?.();
                event.stopPropagation?.();
                end(false);
              }
            },
          }
        : {})}
      {...responder?.panHandlers}
      style={[
        styles.handle,
        web && noGesture,
        lifted === 'pointer' && grabbing,
        lifted !== null && styles.handleOn,
        focused && focusRing,
        disabled && styles.handleOff,
      ]}
    >
      <Grip color={lifted ? colors.primary : colors.muted} />
    </View>
  );
}

/** The usual grip: two columns of three dots. Drawn, so it looks the same on every platform. */
function Grip({ color }: { color: string }) {
  return (
    <View style={styles.grip} aria-hidden importantForAccessibility="no-hide-descendants">
      {[0, 1].map((column) => (
        <View key={column} style={styles.gripColumn}>
          {[0, 1, 2].map((dot) => (
            <View key={dot} style={[styles.dot, { backgroundColor: color }]} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: GAP },
  row: { gap: GAP },
  lifted: { zIndex: 20 },
  raised: { ...shadows.md, borderRadius: radii.md, opacity: 0.98 },
  // A full 44 dp touch target on every platform (the grip drawn inside is small).
  handle: {
    width: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
  },
  grip: { flexDirection: 'row', gap: 3 },
  gripColumn: { gap: 3 },
  dot: { width: 4, height: 4, borderRadius: 2 },
  // Keeps the tick and the title of a row that cannot be moved in line with the rows that can.
  spacer: { width: MIN_TOUCH },
  handleOn: { backgroundColor: colors.surfaceMuted },
  handleOff: { opacity: 0.4 },
});
