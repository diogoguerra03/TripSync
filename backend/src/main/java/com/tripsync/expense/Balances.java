package com.tripsync.expense;

import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.UUID;

/**
 * Balances, derived from the records and never stored:
 *
 * <pre>balance = paid expenses - shares owed + settlements sent - settlements received</pre>
 *
 * Positive: the participant is owed money. Negative: they owe it. Over all participants it adds up to zero.
 * Deleted records count for nothing, and settlements are never spending. Inconsistent input is a failure
 * ({@link IllegalStateException}: records that break the rules), never something to correct silently.
 *
 * <p>Reading the records: they must all come from ONE database snapshot (one statement, or a REPEATABLE READ
 * read-only transaction), or a commit between two reads can give figures that belong to no state of the trip. The
 * participants have to be read in that snapshot too, or after the records.
 */
final class Balances {

    /** One expense with its shares. */
    record Expense(UUID payerId, long amountMinor, List<Share> shares, boolean deleted) {
    }

    /** One payment made outside the application. Nothing stores these yet. */
    record Settlement(UUID fromId, UUID toId, long amountMinor, boolean deleted) {
    }

    record Balance(long paid, long owed, long sent, long received) {

        static final Balance NONE = new Balance(0, 0, 0, 0);

        long net() {
            return Math.addExact(Math.subtractExact(paid, owed), Math.subtractExact(sent, received));
        }
    }

    private Balances() {
    }

    /**
     * @param participants everyone of the trip's financial history, former members too; each gets an entry
     * @return the balances in {@link Splits#BY_ID} order
     */
    static SortedMap<UUID, Balance> of(Collection<UUID> participants, Collection<Expense> expenses,
            Collection<Settlement> settlements) {
        SortedMap<UUID, Balance> balances = new TreeMap<>(Splits.BY_ID);
        participants.forEach(id -> balances.put(id, Balance.NONE));
        for (Expense expense : expenses) {
            if (expense.deleted()) {
                continue;
            }
            requireConsistent(expense);
            add(balances, expense.payerId(), new Balance(expense.amountMinor(), 0, 0, 0));
            for (Share share : expense.shares()) {
                add(balances, share.participantId(), new Balance(0, share.amountMinor(), 0, 0));
            }
        }
        for (Settlement payment : settlements) {
            if (payment.deleted()) {
                continue;
            }
            require(ExpenseLimits.isAmount(payment.amountMinor()), "settlement amount");
            require(payment.fromId() != null && !payment.fromId().equals(payment.toId()), "settlement parties");
            add(balances, payment.fromId(), new Balance(0, 0, payment.amountMinor(), 0));
            add(balances, payment.toId(), new Balance(0, 0, 0, payment.amountMinor()));
        }
        long sum = 0;
        for (Balance balance : balances.values()) {
            sum = Math.addExact(sum, balance.net());
        }
        require(sum == 0, "balances do not add up to zero");
        return Collections.unmodifiableSortedMap(balances);
    }

    /** The trip's spending: its live expenses. Settlements are not part of it. */
    static long totalSpent(Collection<Expense> expenses) {
        long total = 0;
        for (Expense expense : expenses) {
            if (!expense.deleted()) {
                requireConsistent(expense);
                total = Math.addExact(total, expense.amountMinor());
            }
        }
        return total;
    }

    private static void requireConsistent(Expense expense) {
        require(ExpenseLimits.isAmount(expense.amountMinor()), "expense amount");
        require(!expense.shares().isEmpty() && expense.shares().size() <= ExpenseLimits.MAX_SHARES, "share count");
        Set<UUID> seen = new HashSet<>();
        long sum = 0;
        for (Share share : expense.shares()) {
            require(seen.add(share.participantId()), "duplicate share");
            require(share.amountMinor() > 0, "share amount");
            sum = Math.addExact(sum, share.amountMinor());
        }
        require(sum == expense.amountMinor(), "shares do not match the expense");
    }

    private static void add(SortedMap<UUID, Balance> balances, UUID id, Balance more) {
        require(id != null && balances.containsKey(id), "unknown participant");
        balances.merge(id, more, (a, b) -> new Balance(Math.addExact(a.paid(), b.paid()),
                Math.addExact(a.owed(), b.owed()), Math.addExact(a.sent(), b.sent()),
                Math.addExact(a.received(), b.received())));
    }

    private static void require(boolean condition, String problem) {
        if (!condition) {
            throw new IllegalStateException("Inconsistent financial records: " + problem);
        }
    }
}
