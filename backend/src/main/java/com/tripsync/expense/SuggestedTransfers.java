package com.tripsync.expense;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Payments that would bring every balance to zero. Suggestions only: derived on demand, never stored, and not who
 * originally owed whom. Deterministic debtor-creditor matching: both sides ordered by the size of the balance
 * (largest first), then by participant id; the first debtor pays the first creditor the smaller of the two
 * remaining amounts, and whoever reaches zero drops out. At most one transfer fewer than there are people with a
 * balance, but NOT always the fewest possible.
 */
final class SuggestedTransfers {

    record Transfer(UUID fromId, UUID toId, long amountMinor) {
    }

    private SuggestedTransfers() {
    }

    /** @param balances net balance by participant (positive: is owed); they must add up to zero */
    static List<Transfer> of(Map<UUID, Long> balances) {
        long sum = 0;
        for (long balance : balances.values()) {
            sum = Math.addExact(sum, balance);
        }
        if (sum != 0) {
            throw new IllegalStateException("Inconsistent financial records: balances do not add up to zero");
        }
        List<Open> creditors = side(balances, 1);
        List<Open> debtors = side(balances, -1);
        List<Transfer> transfers = new ArrayList<>();
        int c = 0;
        int d = 0;
        while (c < creditors.size() && d < debtors.size()) {
            Open creditor = creditors.get(c);
            Open debtor = debtors.get(d);
            long amount = Math.min(creditor.remaining, debtor.remaining);
            transfers.add(new Transfer(debtor.id, creditor.id, amount));
            creditor.remaining -= amount;
            debtor.remaining -= amount;
            if (creditor.remaining == 0) {
                c++;
            }
            if (debtor.remaining == 0) {
                d++;
            }
        }
        return List.copyOf(transfers);
    }

    private static final class Open {
        private final UUID id;
        private long remaining;

        private Open(UUID id, long remaining) {
            this.id = id;
            this.remaining = remaining;
        }
    }

    /** One side's participants with the size of their balance, largest first. */
    private static List<Open> side(Map<UUID, Long> balances, int sign) {
        return balances.entrySet().stream()
                .filter(e -> Long.signum(e.getValue()) == sign)
                .map(e -> new Open(e.getKey(), Math.absExact(e.getValue())))
                .sorted(Comparator.<Open>comparingLong(o -> o.remaining).reversed()
                        .thenComparing(o -> o.id, Splits.BY_ID))
                .toList();
    }
}
