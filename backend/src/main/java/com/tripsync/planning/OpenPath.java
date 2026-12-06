package com.tripsync.planning;

import com.tripsync.routing.Point;
import java.util.ArrayList;
import java.util.List;

/**
 * The shortest way to fill the movable places of a path that also passes through fixed points, in straight lines.
 *
 * <p>The path is a series of places, each either fixed or open; the movable points go into the open places, one each.
 * It starts wherever its first place is and ends at its last: nothing returns anywhere. Between two open places there
 * may be fixed points (a "gap"), so what a step costs depends on which places it joins. Legs are whole metres, so
 * sums and comparisons are exact and the same input always gives the same answer.
 *
 * <p>Up to {@link #EXACT_LIMIT} movable points the answer is optimal (dynamic programming over subsets,
 * O(2^m·m²) time, O(2^m·m) memory), and among equally short ones the closest to the given order. Beyond that it is a
 * good one, not provably the best: nearest neighbour and the given order (and, up to {@link #MANY_STARTS_LIMIT}
 * points, a nearest neighbour from every point), each improved by 2-opt and Or-opt with a bounded number of
 * evaluations; O(m²) memory.
 */
final class OpenPath {

    static final int EXACT_LIMIT = 12;
    /** Legs looked at by one local search at most. A count, not a clock: results do not depend on the machine. */
    static final long SEARCH_BUDGET = 4_000_000;
    /** Up to this many points, without a required start, every point is also tried as the first. */
    static final int MANY_STARTS_LIMIT = 40;
    /** The longest run Or-opt moves. */
    private static final int RUN = 3;
    private static final int NONE = -1;

    private final int m;
    /** Metres between movable points. */
    private final long[][] between;
    /**
     * For each of the m + 1 gaps (before the first open place, between two, after the last): metres from each movable
     * point to the gap's first fixed point, from its last to each movable point, and along the gap itself. Null where
     * the gap has no fixed point.
     */
    private final long[][] intoGap;
    private final long[][] outOfGap;
    private final long[] alongGap;
    /** How many of the gaps 0..k-1 have fixed points, for k up to m + 1. */
    private final int[] gapsBefore;

    /**
     * @param places the path in order: a point for a fixed place, null for an open one
     * @param movable the points to place, in their current order; as many as there are open places
     */
    OpenPath(List<Point> places, List<Point> movable) {
        m = movable.size();
        between = new long[m][m];
        for (int i = 0; i < m; i++) {
            for (int j = i + 1; j < m; j++) {
                between[i][j] = between[j][i] = metres(movable.get(i), movable.get(j));
            }
        }
        List<List<Point>> gaps = new ArrayList<>();
        gaps.add(new ArrayList<>());
        for (Point place : places) {
            if (place == null) {
                gaps.add(new ArrayList<>());
            } else {
                gaps.getLast().add(place);
            }
        }
        if (gaps.size() != m + 1) {
            throw new IllegalArgumentException("as many open places as movable points");
        }
        intoGap = new long[m + 1][];
        outOfGap = new long[m + 1][];
        alongGap = new long[m + 1];
        gapsBefore = new int[m + 2];
        for (int k = 0; k <= m; k++) {
            List<Point> gap = gaps.get(k);
            gapsBefore[k + 1] = gapsBefore[k] + (gap.isEmpty() ? 0 : 1);
            if (gap.isEmpty()) {
                continue;
            }
            intoGap[k] = new long[m];
            outOfGap[k] = new long[m];
            for (int i = 0; i < m; i++) {
                intoGap[k][i] = metres(movable.get(i), gap.getFirst());
                outOfGap[k][i] = metres(gap.getLast(), movable.get(i));
            }
            for (int i = 0; i + 1 < gap.size(); i++) {
                alongGap[k] += metres(gap.get(i), gap.get(i + 1));
            }
        }
    }

    private static long metres(Point from, Point to) {
        return Math.round(from.metersTo(to));
    }

    /** Whether {@link #shortest} proves its answer optimal. */
    boolean exact() {
        return m <= EXACT_LIMIT;
    }

    /** The length of the path with the movable points in this order (indices into the current order). */
    long length(int[] order) {
        long sum = 0;
        for (int k = 0; k <= m; k++) {
            sum += step(k, k == 0 ? NONE : order[k - 1], k == m ? NONE : order[k]);
        }
        return sum;
    }

    /** Through gap {@code k}, from movable point {@code from} to {@code to}; either may be absent at an end. */
    private long step(int k, int from, int to) {
        if (intoGap[k] == null) {
            return from == NONE || to == NONE ? 0 : between[from][to];
        }
        return (from == NONE ? 0 : intoGap[k][from]) + alongGap[k] + (to == NONE ? 0 : outOfGap[k][to]);
    }

    /** @param first the point that has to take the first open place, or -1 */
    int[] shortest(int first) {
        if (m == 0) {
            return new int[0];
        }
        return exact() ? optimal(first) : heuristic(first);
    }

    /** rest[used][last]: the shortest way to finish when the points in {@code used} are placed, {@code last} last. */
    private int[] optimal(int first) {
        int all = (1 << m) - 1;
        long[][] rest = new long[all + 1][m];
        for (int used = all; used > 0; used--) {
            int k = Integer.bitCount(used);
            for (int last = 0; last < m; last++) {
                if ((used & 1 << last) == 0) {
                    continue;
                }
                long best = used == all ? step(m, last, NONE) : Long.MAX_VALUE;
                for (int next = 0; next < m; next++) {
                    if ((used & 1 << next) == 0) {
                        best = Math.min(best, step(k, last, next) + rest[used | 1 << next][next]);
                    }
                }
                rest[used][last] = best;
            }
        }
        // Forwards, taking at each place the earliest point of the current order that still gives the shortest path.
        int[] order = new int[m];
        int used = 0;
        int last = NONE;
        for (int k = 0; k < m; k++) {
            long best = Long.MAX_VALUE;
            int chosen = NONE;
            for (int next = 0; next < m; next++) {
                if ((used & 1 << next) != 0 || (k == 0 && first != NONE && next != first)) {
                    continue;
                }
                long length = step(k, last, next) + rest[used | 1 << next][next];
                if (length < best) {
                    best = length;
                    chosen = next;
                }
            }
            order[k] = chosen;
            used |= 1 << chosen;
            last = chosen;
        }
        return order;
    }

    /** What {@link #shortest} does beyond the exact limit; callable below it so that the two can be compared. */
    int[] heuristic(int first) {
        int[] current = new int[m];
        int at = 0;
        if (first != NONE) {
            current[at++] = first;
        }
        for (int i = 0; i < m; i++) {
            if (i != first) {
                current[at++] = i;
            }
        }
        int fixed = first == NONE ? 0 : 1;
        int[] near = nearestNeighbour(first);
        improve(near, fixed);
        improve(current, fixed);
        // A tie goes to the order that started from the current one, then to the earlier start.
        int[] best = length(near) < length(current) ? near : current;
        if (first == NONE && m <= MANY_STARTS_LIMIT) {
            // A day of ordinary size can afford a nearest neighbour from every point.
            for (int start = 0; start < m; start++) {
                int[] other = nearestNeighbour(start);
                improve(other, 0);
                if (length(other) < length(best)) {
                    best = other;
                }
            }
        }
        return best;
    }

    private int[] nearestNeighbour(int first) {
        int[] order = new int[m];
        boolean[] used = new boolean[m];
        int last = NONE;
        for (int k = 0; k < m; k++) {
            int chosen = k == 0 ? first : NONE;
            if (chosen == NONE) {
                long best = Long.MAX_VALUE;
                for (int next = 0; next < m; next++) {
                    if (!used[next] && step(k, last, next) < best) {
                        best = step(k, last, next);
                        chosen = next;
                    }
                }
            }
            order[k] = chosen;
            used[chosen] = true;
            last = chosen;
        }
        return order;
    }

    /**
     * Reverses stretches of the order (2-opt) and moves short runs elsewhere (Or-opt) while that shortens it and the
     * budget lasts. Never lengthens it. The first {@code fixed} places are left alone.
     */
    private void improve(int[] order, int fixed) {
        long[] spent = {0};
        boolean better = true;
        while (better && spent[0] <= SEARCH_BUDGET) {
            better = twoOpt(order, fixed, spent);
            better |= orOpt(order, fixed, spent);
        }
    }

    private boolean twoOpt(int[] order, int fixed, long[] spent) {
        boolean better = false;
        for (int a = fixed; a < m - 1; a++) {
            for (int b = a + 1; b < m; b++) {
                // With no fixed point inside the stretch, only its two ends change: legs are symmetric.
                boolean plain = plain(a, b);
                spent[0] += plain ? 1 : b - a + 2;
                if (spent[0] > SEARCH_BUDGET) {
                    return false;
                }
                if (reversalChange(order, a, b, plain) < 0) {
                    reverse(order, a, b);
                    better = true;
                }
            }
        }
        return better;
    }

    /** Swaps neighbouring stretches a..mid-1 and mid..b, one of them at most {@link #RUN} long. */
    private boolean orOpt(int[] order, int fixed, long[] spent) {
        boolean better = false;
        for (int a = fixed; a < m - 1; a++) {
            for (int b = a + 1; b < m; b++) {
                int size = b - a + 1;
                for (int run = 1; run <= RUN && run < size; run++) {
                    // The run goes from the front to the back, or from the back to the front.
                    for (int mid : new int[] {a + run, b - run + 1}) {
                        boolean plain = plain(a, b);
                        spent[0] += plain ? 1 : size + 1;
                        if (spent[0] > SEARCH_BUDGET) {
                            return false;
                        }
                        if (swapChange(order, a, mid, b, plain) < 0) {
                            reverse(order, a, mid - 1);
                            reverse(order, mid, b);
                            reverse(order, a, b);
                            better = true;
                        }
                    }
                }
            }
        }
        return better;
    }

    /** Whether no gap between the places a..b has a fixed point. */
    boolean plain(int a, int b) {
        return gapsBefore[b + 1] == gapsBefore[a + 1];
    }

    /** How the length changes if the stretch mid..b is put before the stretch a..mid-1. */
    long swapChange(int[] order, int a, int mid, int b, boolean plain) {
        int before = a == 0 ? NONE : order[a - 1];
        int after = b == m - 1 ? NONE : order[b + 1];
        int moved = b - mid + 1;
        if (plain) {
            return step(a, before, order[mid]) + step(a + moved, order[b], order[a])
                    + step(b + 1, order[mid - 1], after)
                    - step(a, before, order[a]) - step(mid, order[mid - 1], order[mid])
                    - step(b + 1, order[b], after);
        }
        long delta = 0;
        int oldLast = before;
        int newLast = before;
        for (int k = a; k <= b; k++) {
            int next = k - a < moved ? order[mid + k - a] : order[k - moved];
            delta += step(k, newLast, next) - step(k, oldLast, order[k]);
            newLast = next;
            oldLast = order[k];
        }
        return delta + step(b + 1, newLast, after) - step(b + 1, oldLast, after);
    }

    /** How the length changes if the places a..b are filled in reverse. */
    long reversalChange(int[] order, int a, int b, boolean plain) {
        int before = a == 0 ? NONE : order[a - 1];
        int after = b == m - 1 ? NONE : order[b + 1];
        long delta = step(a, before, order[b]) + step(b + 1, order[a], after)
                - step(a, before, order[a]) - step(b + 1, order[b], after);
        if (!plain) {
            for (int k = a + 1; k <= b; k++) {
                // Place k - 1 takes order[a + b - k + 1] and place k takes order[a + b - k].
                delta += step(k, order[a + b - k + 1], order[a + b - k]) - step(k, order[k - 1], order[k]);
            }
        }
        return delta;
    }

    private static void reverse(int[] order, int a, int b) {
        for (int i = a, j = b; i < j; i++, j--) {
            int swap = order[i];
            order[i] = order[j];
            order[j] = swap;
        }
    }
}
