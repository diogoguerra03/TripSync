package com.tripsync.expense;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.expense.Balances.Expense;
import com.tripsync.expense.Balances.Settlement;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class BalancesTest {

    private static final UUID ANA = UUID.fromString("00000000-0000-0000-0000-00000000000a");
    private static final UUID BRUNO = UUID.fromString("00000000-0000-0000-0000-00000000000b");
    private static final UUID CARLA = UUID.fromString("00000000-0000-0000-0000-00000000000c");
    private static final List<UUID> ALL = List.of(ANA, BRUNO, CARLA);

    private static Expense equal(UUID payer, long amount, List<UUID> people) {
        return new Expense(payer, amount, Splits.equal(amount, people), false);
    }

    /** The worked example of the architecture report. */
    private static final List<Expense> EXPENSES = List.of(equal(ANA, 9000, ALL), equal(BRUNO, 10_000, ALL),
            equal(CARLA, 4000, List.of(ANA, BRUNO)));

    private static Map<UUID, Long> net(List<Expense> expenses, List<Settlement> settlements) {
        Map<UUID, Long> net = new LinkedHashMap<>();
        Balances.of(ALL, expenses, settlements).forEach((id, balance) -> net.put(id, balance.net()));
        return net;
    }

    @Test
    void paidMinusOwedAndAPartialPaymentMovesTheBalanceButNotTheSpending() {
        assertThat(Balances.of(ALL, EXPENSES, List.of()).get(CARLA))
                .isEqualTo(new Balances.Balance(4000, 6333, 0, 0));
        assertThat(net(EXPENSES, List.of())).containsExactly(Map.entry(ANA, 666L), Map.entry(BRUNO, 1667L),
                Map.entry(CARLA, -2333L));

        assertThat(net(EXPENSES, List.of(new Settlement(CARLA, BRUNO, 1000, false))))
                .containsExactly(Map.entry(ANA, 666L), Map.entry(BRUNO, 667L), Map.entry(CARLA, -1333L));
        assertThat(Balances.totalSpent(EXPENSES)).isEqualTo(23_000);
    }

    @Test
    void balancesComeInCanonicalIdOrder() {
        UUID high = UUID.fromString("f0000000-0000-0000-0000-000000000001"); // negative as a signed long

        assertThat(Balances.of(List.of(high, CARLA, ANA), List.of(), List.of()).keySet())
                .containsExactly(ANA, CARLA, high);
    }

    @Test
    void paymentsBeyondTheDebtReverseIt() {
        assertThat(net(EXPENSES, List.of(new Settlement(CARLA, BRUNO, 5000, false))).get(CARLA)).isEqualTo(2667);
    }

    @Test
    void deletedRecordsCountForNothingAndSomebodyWithoutRecordsStaysAtZero() {
        var expenses = new ArrayList<>(EXPENSES);
        expenses.add(new Expense(ANA, 500, List.of(), true)); // not even looked at
        UUID idle = UUID.randomUUID();

        var balances = Balances.of(List.of(ANA, BRUNO, CARLA, idle), expenses,
                List.of(new Settlement(CARLA, BRUNO, 999, true)));

        assertThat(balances.get(idle)).isEqualTo(Balances.Balance.NONE);
        assertThat(balances.get(ANA).net()).isEqualTo(666);
        assertThat(Balances.totalSpent(expenses)).isEqualTo(23_000);
    }

    @Test
    void recordsThatBreakTheRulesFailInsteadOfBeingCorrected() {
        UUID stranger = UUID.randomUUID();
        List<Expense> bad = List.of(
                new Expense(ANA, 100, List.of(new Share(ANA, 99)), false),
                new Expense(ANA, 100, List.of(new Share(ANA, 101), new Share(BRUNO, -1)), false),
                new Expense(ANA, 100, List.of(new Share(ANA, 50), new Share(ANA, 50)), false),
                new Expense(ANA, 100, List.of(), false),
                new Expense(ANA, 0, List.of(new Share(ANA, 0)), false),
                new Expense(stranger, 100, List.of(new Share(ANA, 100)), false),
                new Expense(ANA, 100, List.of(new Share(stranger, 100)), false));
        for (Expense expense : bad) {
            assertThatThrownBy(() -> Balances.of(ALL, List.of(expense), List.of()))
                    .isInstanceOf(IllegalStateException.class);
        }
        for (Settlement settlement : List.of(new Settlement(ANA, ANA, 1, false), new Settlement(ANA, BRUNO, 0, false),
                new Settlement(ANA, BRUNO, ExpenseLimits.MAX_AMOUNT + 1, false),
                new Settlement(ANA, stranger, 1, false))) {
            assertThatThrownBy(() -> Balances.of(ALL, List.of(), List.of(settlement)))
                    .isInstanceOf(IllegalStateException.class);
        }
    }

    @Test
    void theLargestTripStaysExactAndFarBelowWhatAClientCanHold() {
        List<Expense> expenses = Collections.nCopies(ExpenseLimits.MAX_LIVE_EXPENSES,
                new Expense(ANA, ExpenseLimits.MAX_AMOUNT, List.of(new Share(BRUNO, ExpenseLimits.MAX_AMOUNT)),
                        false));
        List<Settlement> payments = Collections.nCopies(ExpenseLimits.MAX_LIVE_SETTLEMENTS,
                new Settlement(ANA, BRUNO, ExpenseLimits.MAX_AMOUNT, false));

        long owed = Balances.of(ALL, expenses, payments).get(ANA).net();

        assertThat(owed).isEqualTo(199_999_999_998_000L).isLessThan(1L << 53);
        assertThat(Balances.totalSpent(expenses)).isEqualTo(99_999_999_999_000L);
        assertThatThrownBy(() -> new Balances.Balance(Long.MAX_VALUE, -1, 0, 0).net())
                .isInstanceOf(ArithmeticException.class);
    }

    @Test
    void seededRandomHistoriesAlwaysAddUpToZeroAndTheSuggestionsSettleThem() {
        Random random = new Random(7_202);
        for (int round = 0; round < 300; round++) {
            List<UUID> people = new ArrayList<>();
            for (int i = 2 + random.nextInt(12); i > 0; i--) {
                people.add(new UUID(random.nextLong(), random.nextLong()));
            }
            List<Expense> expenses = new ArrayList<>();
            for (int i = random.nextInt(30); i > 0; i--) {
                List<UUID> some = new ArrayList<>(people);
                Collections.shuffle(some, random);
                some = some.subList(0, 1 + random.nextInt(some.size()));
                long amount = some.size() + random.nextInt(1_000_000);
                expenses.add(equal(people.get(random.nextInt(people.size())), amount, some));
            }
            List<Settlement> payments = new ArrayList<>();
            for (int i = random.nextInt(5); i > 0; i--) {
                payments.add(new Settlement(people.get(0), people.get(1), 1 + random.nextInt(5000), random.nextBoolean()));
            }

            Map<UUID, Long> net = new LinkedHashMap<>();
            Balances.of(people, expenses, payments).forEach((id, balance) -> net.put(id, balance.net()));
            assertThat(net.values().stream().mapToLong(Long::longValue).sum()).isZero();

            Map<UUID, Long> after = new LinkedHashMap<>(net);
            var transfers = SuggestedTransfers.of(net);
            for (var transfer : transfers) {
                assertThat(transfer.amountMinor()).isPositive();
                assertThat(transfer.fromId()).isNotEqualTo(transfer.toId());
                assertThat(net.get(transfer.fromId())).isNegative();
                assertThat(net.get(transfer.toId())).isPositive();
                after.merge(transfer.fromId(), transfer.amountMinor(), Long::sum);
                after.merge(transfer.toId(), -transfer.amountMinor(), Long::sum);
            }
            assertThat(after.values()).allMatch(v -> v == 0);
            assertThat(transfers.size()).isLessThanOrEqualTo(
                    (int) Math.max(0, net.values().stream().filter(v -> v != 0).count() - 1));
            Collections.shuffle(expenses, random);
            List<UUID> reordered = new ArrayList<>(people);
            Collections.shuffle(reordered, random);
            Map<UUID, Long> again = new java.util.HashMap<>();
            Balances.of(reordered, expenses, payments).forEach((id, balance) -> again.put(id, balance.net()));
            assertThat(SuggestedTransfers.of(again)).isEqualTo(transfers);
        }
    }
}
