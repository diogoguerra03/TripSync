package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.expense.ExpenseRuleException.Rule;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class SplitsTest {

    private static final UUID A = UUID.fromString("00000000-0000-0000-0000-00000000000a");
    private static final UUID B = UUID.fromString("7fffffff-0000-0000-0000-00000000000b");
    /** Negative as a signed long: UUID.compareTo would put it first. */
    private static final UUID C = UUID.fromString("f0000000-0000-0000-0000-00000000000c");

    private static List<Long> amounts(List<Share> shares) {
        return shares.stream().map(Share::amountMinor).toList();
    }

    private static void refused(Rule rule, Runnable split) {
        assertThatThrownBy(split::run).isInstanceOfSatisfying(ExpenseRuleException.class,
                e -> assertThat(e.rule()).isEqualTo(rule));
    }

    @Test
    void theRemainderGoesToTheFirstIdsInCanonicalTextOrder() {
        assertThat(Splits.equal(10_000, List.of(C, B, A)))
                .containsExactly(new Share(A, 3334), new Share(B, 3333), new Share(C, 3333));
        assertThat(Splits.equal(5, List.of(C, A, B)))
                .containsExactly(new Share(A, 2), new Share(B, 2), new Share(C, 1));
        // Whole yen, the same arithmetic.
        assertThat(amounts(Splits.equal(1000, List.of(A, B, C)))).containsExactly(334L, 333L, 333L);
        assertThat(A.compareTo(C)).as("signed order differs").isPositive();
    }

    @Test
    void theSmallestAndLargestAmountsAreSharedExactly() {
        assertThat(amounts(Splits.equal(3, List.of(A, B, C)))).containsExactly(1L, 1L, 1L);
        assertThat(amounts(Splits.equal(ExpenseLimits.MAX_AMOUNT, List.of(A, B))))
                .containsExactly(50_000_000_000L, 49_999_999_999L);
        assertThat(amounts(Splits.equal(1, List.of(A)))).containsExactly(1L);
    }

    @ParameterizedTest
    @ValueSource(longs = {Long.MIN_VALUE, -1, 0, 100_000_000_000L, Long.MAX_VALUE})
    void amountsOutsideTheRangeAreRefused(long total) {
        refused(Rule.AMOUNT_OUT_OF_RANGE, () -> Splits.equal(total, List.of(A)));
        refused(Rule.AMOUNT_OUT_OF_RANGE, () -> Splits.exact(total, List.of(new Share(A, total))));
    }

    @Test
    void anEqualSplitNeedsOneToFiftyDistinctPeopleAndAUnitForEach() {
        refused(Rule.AMOUNT_TOO_SMALL_TO_SPLIT, () -> Splits.equal(2, List.of(A, B, C)));
        refused(Rule.PARTICIPANT_COUNT, () -> Splits.equal(100, List.of()));
        refused(Rule.DUPLICATE_PARTICIPANT, () -> Splits.equal(100, List.of(A, B, A)));
        refused(Rule.MISSING_PARTICIPANT, () -> Splits.equal(100, Collections.singletonList(null)));
        List<UUID> fifty = IntStream.range(0, 50).mapToObj(i -> UUID.randomUUID()).toList();
        assertThat(Splits.equal(50, fifty)).hasSize(50);
        List<UUID> more = new ArrayList<>(fifty);
        more.add(UUID.randomUUID());
        refused(Rule.PARTICIPANT_COUNT, () -> Splits.equal(1000, more));
    }

    @Test
    void anExactSplitKeepsTheAmountsAndRefusesAnyOtherTotal() {
        assertThat(Splits.exact(100, List.of(new Share(C, 1), new Share(A, 99))))
                .containsExactly(new Share(A, 99), new Share(C, 1));
        refused(Rule.SHARES_DO_NOT_MATCH_TOTAL, () -> Splits.exact(100, List.of(new Share(A, 99))));
        refused(Rule.SHARES_DO_NOT_MATCH_TOTAL,
                () -> Splits.exact(100, List.of(new Share(A, 99), new Share(B, 2))));
        refused(Rule.SHARE_NOT_POSITIVE, () -> Splits.exact(100, List.of(new Share(A, 100), new Share(B, 0))));
        refused(Rule.SHARE_NOT_POSITIVE, () -> Splits.exact(100, List.of(new Share(A, 101), new Share(B, -1))));
        refused(Rule.DUPLICATE_PARTICIPANT,
                () -> Splits.exact(100, List.of(new Share(A, 50), new Share(A, 50))));
        // Shares whose sum would overflow a long.
        refused(Rule.SHARES_DO_NOT_MATCH_TOTAL,
                () -> Splits.exact(100, List.of(new Share(A, Long.MAX_VALUE), new Share(B, Long.MAX_VALUE))));
    }

    @Test
    void seededRandomEqualSplitsConserveEveryUnitWhateverTheOrder() {
        Random random = new Random(7_201);
        for (int round = 0; round < 2_000; round++) {
            List<UUID> people = new ArrayList<>();
            for (int i = 1 + random.nextInt(50); i > 0; i--) {
                people.add(new UUID(random.nextLong(), random.nextLong()));
            }
            long total = people.size() + random.nextLong(ExpenseLimits.MAX_AMOUNT - people.size() + 1);

            List<Share> shares = Splits.equal(total, people);
            Collections.shuffle(people, random);

            assertThat(Splits.equal(total, people)).isEqualTo(shares);
            assertThat(shares.stream().mapToLong(Share::amountMinor).sum()).isEqualTo(total);
            long most = shares.get(0).amountMinor();
            assertThat(shares).allSatisfy(s -> assertThat(s.amountMinor()).isBetween(Math.max(1, most - 1), most));
            assertThat(amounts(shares)).isSortedAccordingTo(Collections.reverseOrder());
        }
    }
}
