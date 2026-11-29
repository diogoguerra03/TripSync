package com.tripsync.expense;

import com.tripsync.expense.ExpenseRuleException.Rule;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/** The two ways of sharing an expense out. Exact integer arithmetic; the result adds up to the total. */
final class Splits {

    /**
     * Ascending order of the canonical (lower-case) text of a participant id: the order PostgreSQL gives uuids, and
     * the one a client gets by comparing the strings. NOT {@link UUID#compareTo}, which is signed.
     */
    static final Comparator<UUID> BY_ID = Comparator.comparing(UUID::toString);

    private Splits() {
    }

    /**
     * Everybody gets {@code total / n}; the first {@code total % n} participants in {@link #BY_ID} order get one
     * minor unit more. The order of the argument does not matter.
     *
     * @return the shares in {@link #BY_ID} order, each at least 1
     */
    static List<Share> equal(long total, Collection<UUID> participants) {
        requireAmount(total);
        List<UUID> ids = checked(participants);
        int n = ids.size();
        if (total < n) {
            throw new ExpenseRuleException(Rule.AMOUNT_TOO_SMALL_TO_SPLIT);
        }
        long base = total / n;
        long remainder = total % n;
        List<Share> shares = new ArrayList<>(n);
        for (int i = 0; i < n; i++) {
            shares.add(new Share(ids.get(i), i < remainder ? base + 1 : base));
        }
        return List.copyOf(shares);
    }

    /**
     * The amounts as given, which must be positive and add up to exactly the total.
     *
     * @return the same shares in {@link #BY_ID} order
     */
    static List<Share> exact(long total, Collection<Share> wanted) {
        requireAmount(total);
        if (wanted == null || wanted.stream().anyMatch(Objects::isNull)) {
            throw new ExpenseRuleException(Rule.MISSING_PARTICIPANT);
        }
        checked(wanted.stream().map(Share::participantId).toList());
        if (wanted.stream().anyMatch(share -> share.amountMinor() < 1)) {
            throw new ExpenseRuleException(Rule.SHARE_NOT_POSITIVE);
        }
        long sum = 0;
        for (Share share : wanted) {
            if (share.amountMinor() > total) {
                throw new ExpenseRuleException(Rule.SHARES_DO_NOT_MATCH_TOTAL);
            }
            sum = Math.addExact(sum, share.amountMinor());
        }
        if (sum != total) {
            throw new ExpenseRuleException(Rule.SHARES_DO_NOT_MATCH_TOTAL);
        }
        return wanted.stream().sorted(Comparator.comparing(Share::participantId, BY_ID)).toList();
    }

    private static void requireAmount(long total) {
        if (!ExpenseLimits.isAmount(total)) {
            throw new ExpenseRuleException(Rule.AMOUNT_OUT_OF_RANGE);
        }
    }

    /** 1 to 50 distinct ids, sorted. */
    private static List<UUID> checked(Collection<UUID> participants) {
        if (participants == null || participants.isEmpty() || participants.size() > ExpenseLimits.MAX_SHARES) {
            throw new ExpenseRuleException(Rule.PARTICIPANT_COUNT);
        }
        Set<UUID> seen = new HashSet<>();
        for (UUID id : participants) {
            if (id == null) {
                throw new ExpenseRuleException(Rule.MISSING_PARTICIPANT);
            }
            if (!seen.add(id)) {
                throw new ExpenseRuleException(Rule.DUPLICATE_PARTICIPANT);
            }
        }
        return seen.stream().sorted(BY_ID).toList();
    }
}
