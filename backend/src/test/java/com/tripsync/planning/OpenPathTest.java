package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import com.tripsync.routing.Point;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The search, against brute force for small sets and its own guarantees for larger ones. All data is synthetic. */
class OpenPathTest {

    private static Point at(double latitude, double longitude) {
        return Point.of(latitude, longitude);
    }

    /** About 1.1 km a step, northwards. */
    private static Point north(int steps) {
        return at(38 + steps * 0.01, -9);
    }

    private static List<Point> open(int count) {
        return new ArrayList<>(Collections.nCopies(count, null));
    }

    private static int[] identity(int m) {
        return IntStream.range(0, m).toArray();
    }

    private static List<Point> random(Random random, int count) {
        return IntStream.range(0, count)
                .mapToObj(i -> at(38.70 + random.nextDouble() * 0.1, -9.20 + random.nextDouble() * 0.1))
                .toList();
    }

    /** Places with {@code movable} open ones and {@code fixed} fixed points mixed in. */
    private static List<Point> places(Random random, int movable, int fixed) {
        List<Point> places = open(movable);
        places.addAll(random(random, fixed));
        Collections.shuffle(places, random);
        return places;
    }

    /** The length of the whole path, computed the obvious way. */
    private static long plainLength(List<Point> places, List<Point> movable, int[] order) {
        long sum = 0;
        Point last = null;
        int next = 0;
        for (Point place : places) {
            Point here = place != null ? place : movable.get(order[next++]);
            sum += last == null ? 0 : Math.round(last.metersTo(here));
            last = here;
        }
        return sum;
    }

    /** Every permutation, in lexicographic order. */
    private static List<int[]> permutations(int m) {
        List<int[]> all = new ArrayList<>();
        permute(new int[m], 0, new boolean[m], all);
        return all;
    }

    private static void permute(int[] order, int at, boolean[] used, List<int[]> all) {
        if (at == order.length) {
            all.add(order.clone());
            return;
        }
        for (int i = 0; i < order.length; i++) {
            if (!used[i]) {
                used[i] = true;
                order[at] = i;
                permute(order, at + 1, used, all);
                used[i] = false;
            }
        }
    }

    private static boolean isPermutation(int[] order) {
        return Arrays.equals(Arrays.stream(order).sorted().toArray(), identity(order.length));
    }

    @Test
    void pointsOnALineAreVisitedInLineFromTheAnchor() {
        List<Point> places = new ArrayList<>(List.of(north(0)));
        places.addAll(open(4));
        OpenPath path = new OpenPath(places, List.of(north(3), north(1), north(4), north(2)));

        int[] best = path.shortest(-1);

        assertThat(best).containsExactly(1, 3, 0, 2);
        assertThat(path.length(best)).isLessThan(path.length(identity(4)));
        assertThat(path.exact()).isTrue();
    }

    @Test
    void aFixedPointBetweenOpenPlacesAndAtTheEndCounts() {
        // start at 0, one open, fixed at 10, one open, fixed at 0: the far movable point belongs next to the far one.
        List<Point> places = Arrays.asList(north(0), null, north(10), null, north(0));
        OpenPath path = new OpenPath(places, List.of(north(9), north(1)));

        assertThat(path.shortest(-1)).containsExactly(0, 1);
        assertThat(path.length(new int[] {0, 1})).isEqualTo(plainLength(places, List.of(north(9), north(1)),
                new int[] {0, 1}));
    }

    @ParameterizedTest
    @ValueSource(ints = {1, 2, 3, 4, 5, 6, 7, 8})
    void theExactSearchMatchesBruteForceWithAndWithoutFixedPointsAndAStart(int movable) {
        Random random = new Random(movable);
        for (int round = 0; round < 40; round++) {
            List<Point> places = places(random, movable, round % 4);
            List<Point> points = random(random, movable);
            OpenPath path = new OpenPath(places, points);
            for (int first : new int[] {-1, movable - 1}) {
                int[] expected = null;
                long shortest = Long.MAX_VALUE;
                for (int[] order : permutations(movable)) {
                    long length = plainLength(places, points, order);
                    assertThat(path.length(order)).isEqualTo(length);
                    if ((first < 0 || order[0] == first) && length < shortest) {
                        shortest = length;
                        expected = order;
                    }
                }
                assertThat(path.shortest(first)).containsExactly(expected);
            }
        }
    }

    @Test
    void amongEquallyShortOrdersTheOneClosestToTheCurrentOneIsChosen() {
        Point here = north(0);
        List<Point> same = List.of(here, here, here, here);

        assertThat(new OpenPath(open(4), same).shortest(-1)).containsExactly(0, 1, 2, 3);
        // A path can be walked either way: without an anchor both ends are free.
        assertThat(new OpenPath(open(3), List.of(north(0), north(1), north(2))).shortest(-1))
                .containsExactly(0, 1, 2);
        assertThat(new OpenPath(open(3), List.of(north(2), north(1), north(0))).shortest(-1))
                .containsExactly(0, 1, 2);
        // Two points at one spot keep their relative order.
        assertThat(new OpenPath(Arrays.asList(north(0), null, null, null), List.of(north(2), north(1), north(1)))
                .shortest(-1)).containsExactly(1, 2, 0);
    }

    @ParameterizedTest
    @ValueSource(ints = {13, 20, 60})
    void theHeuristicNeverLengthensKeepsEveryPointAndRepeatsItself(int movable) {
        Random random = new Random(movable);
        for (int round = 0; round < 20; round++) {
            List<Point> places = places(random, movable, round % 3 == 0 ? 0 : 5);
            List<Point> points = random(random, movable);
            OpenPath path = new OpenPath(places, points);
            assertThat(path.exact()).isFalse();
            for (int first : new int[] {-1, 7}) {
                int[] found = path.shortest(first);

                assertThat(isPermutation(found)).isTrue();
                assertThat(path.length(found)).isEqualTo(plainLength(places, points, found));
                // Without a start: never longer than now. With one: than now with that point brought to the front.
                int[] baseline = first < 0 ? identity(movable)
                        : IntStream.concat(IntStream.of(first), IntStream.range(0, movable).filter(i -> i != 7))
                                .toArray();
                assertThat(path.length(found)).isLessThanOrEqualTo(path.length(baseline));
                if (first >= 0) {
                    assertThat(found[0]).isEqualTo(first);
                }
                assertThat(new OpenPath(places, points).shortest(first)).containsExactly(found);
            }
        }
    }

    /** The shortcuts of the local search against measuring the whole path again, for every move it can make. */
    @ParameterizedTest
    @ValueSource(ints = {0, 1, 4, 9})
    void everyLocalSearchDeltaEqualsTheDifferenceInLength(int fixed) {
        Random random = new Random(fixed + 11);
        int m = 9;
        for (int round = 0; round < 10; round++) {
            OpenPath path = new OpenPath(places(random, m, fixed), random(random, m));
            List<Integer> shuffled = new ArrayList<>(IntStream.range(0, m).boxed().toList());
            Collections.shuffle(shuffled, random);
            int[] order = shuffled.stream().mapToInt(Integer::intValue).toArray();
            for (int a = 0; a < m - 1; a++) {
                for (int b = a + 1; b < m; b++) {
                    int[] reversed = order.clone();
                    for (int i = a; i <= b; i++) {
                        reversed[i] = order[a + b - i];
                    }
                    assertThat(path.reversalChange(order, a, b, path.plain(a, b)))
                            .isEqualTo(path.length(reversed) - path.length(order));
                    for (int mid = a + 1; mid <= b; mid++) {
                        int[] swapped = order.clone();
                        System.arraycopy(order, mid, swapped, a, b - mid + 1);
                        System.arraycopy(order, a, swapped, a + b - mid + 1, mid - a);
                        assertThat(path.swapChange(order, a, mid, b, path.plain(a, b)))
                                .isEqualTo(path.length(swapped) - path.length(order));
                    }
                }
            }
        }
    }

    /** Where the optimum is known the heuristic has to stay close to it. Fixed seed: the figures do not vary. */
    @ParameterizedTest
    @ValueSource(ints = {0, 1, 3})
    void theHeuristicStaysCloseToTheOptimum(int fixed) {
        Random random = new Random(7);
        double sum = 0;
        int runs = 100;
        for (int round = 0; round < runs; round++) {
            OpenPath path = new OpenPath(places(random, 12, fixed), random(random, 12));
            long best = path.length(path.shortest(-1));
            long found = path.length(path.heuristic(-1));
            double gap = (found - best) / (double) best;

            assertThat(gap).isBetween(0.0, 0.15);
            sum += gap;
        }
        assertThat(sum / runs).isLessThan(0.01);
    }

    @Test
    void theHeuristicSortsALargeShuffledLine() {
        List<Integer> steps = new ArrayList<>(IntStream.rangeClosed(1, 40).boxed().toList());
        Collections.shuffle(steps, new Random(1));
        List<Point> places = new ArrayList<>(List.of(north(0)));
        places.addAll(open(40));
        OpenPath path = new OpenPath(places, steps.stream().map(OpenPathTest::north).toList());

        int[] found = path.shortest(-1);

        assertThat(Arrays.stream(found).map(steps::get).toArray()).containsExactly(IntStream.rangeClosed(1, 40)
                .toArray());
    }

    @Test
    void anAlreadyShortestLargeOrderIsLeftAsItIs() {
        List<Point> points = IntStream.range(0, 50).mapToObj(OpenPathTest::north).toList();

        assertThat(new OpenPath(open(50), points).shortest(-1)).containsExactly(identity(50));
    }

    /** A generous ceiling against runaway work, not a benchmark. */
    @Test
    void theLargestDayFinishesInBoundedTimeEvenWithFixedPointsEverywhere() {
        Random random = new Random(500);
        for (int fixed : new int[] {0, 250}) {
            int movable = 500 - fixed;
            List<Point> places = places(random, movable, fixed);
            List<Point> points = random(random, movable);

            long before = System.nanoTime();
            OpenPath path = new OpenPath(places, points);
            int[] found = path.shortest(-1);

            assertThat(Duration.ofNanos(System.nanoTime() - before)).isLessThan(Duration.ofSeconds(5));
            assertThat(isPermutation(found)).isTrue();
            assertThat(path.length(found)).isLessThan(path.length(identity(movable)));
        }
    }

    @Test
    void thereMustBeAsManyOpenPlacesAsPoints() {
        assertThatIllegalArgumentException().isThrownBy(() -> new OpenPath(open(1), List.of()));
    }
}
