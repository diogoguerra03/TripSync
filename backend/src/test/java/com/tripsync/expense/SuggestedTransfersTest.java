package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.expense.SuggestedTransfers.Transfer;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class SuggestedTransfersTest {

    private static UUID id(String last) {
        return UUID.fromString("00000000-0000-0000-0000-00000000000" + last);
    }

    private static final UUID A = id("a");
    private static final UUID B = id("b");
    private static final UUID C = id("c");
    private static final UUID D = id("d");
    private static final UUID E = id("e");

    @Test
    void theLargestDebtorPaysTheLargestCreditorFirst() {
        assertThat(SuggestedTransfers.of(Map.of(A, 666L, B, 1667L, C, -2333L)))
                .containsExactly(new Transfer(C, B, 1667), new Transfer(C, A, 666));
    }

    @Test
    void equalBalancesAreTakenInIdOrder() {
        assertThat(SuggestedTransfers.of(Map.of(D, -5L, C, -5L, B, 5L, A, 5L)))
                .containsExactly(new Transfer(C, A, 5), new Transfer(D, B, 5));
    }

    @Test
    void tiesFollowTheCanonicalTextOrderNotTheSignedOneNorTheMapsOrder() {
        UUID high = UUID.fromString("f0000000-0000-0000-0000-000000000001"); // negative as a signed long
        UUID higher = UUID.fromString("f0000000-0000-0000-0000-000000000002");
        var balances = new java.util.LinkedHashMap<UUID, Long>();
        balances.put(higher, -5L);
        balances.put(high, 5L);
        balances.put(B, -5L);
        balances.put(A, 5L);

        assertThat(SuggestedTransfers.of(balances))
                .containsExactly(new Transfer(B, A, 5), new Transfer(higher, high, 5));
    }

    @Test
    void isDeterministicButNotAlwaysTheFewestTransfers() {
        // 6 -> the one owed 6, and 4 + 5 -> the one owed 9 would be three.
        assertThat(SuggestedTransfers.of(Map.of(A, -6L, B, -4L, C, -5L, D, 9L, E, 6L))).containsExactly(
                new Transfer(A, D, 6), new Transfer(C, D, 3), new Transfer(C, E, 2), new Transfer(B, E, 4));
    }

    @Test
    void settledPeopleGetNothingToDo() {
        assertThat(SuggestedTransfers.of(Map.of())).isEmpty();
        assertThat(SuggestedTransfers.of(Map.of(A, 0L, B, 0L))).isEmpty();
        assertThat(SuggestedTransfers.of(Map.of(A, 0L, B, 1L, C, -1L))).containsExactly(new Transfer(C, B, 1));
    }

    @Test
    void balancesThatDoNotAddUpOrCannotBeHeldAreRefused() {
        assertThatThrownBy(() -> SuggestedTransfers.of(Map.of(A, 1L))).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> SuggestedTransfers.of(Map.of(A, Long.MAX_VALUE, B, 1L)))
                .isInstanceOf(ArithmeticException.class);
        // These add up to zero, but the smallest long has no positive counterpart.
        assertThatThrownBy(() -> SuggestedTransfers.of(Map.of(A, Long.MIN_VALUE, B, Long.MAX_VALUE, C, 1L)))
                .isInstanceOf(ArithmeticException.class);
    }
}
