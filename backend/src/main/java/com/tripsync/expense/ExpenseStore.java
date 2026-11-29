package com.tripsync.expense;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Persistence of a trip's expenses, for the service that will offer them. It writes; it does not decide who may.
 *
 * <p>Every method runs in the caller's transaction (READ COMMITTED). A write needs the trip row lock held by that
 * transaction ({@code TripParticipation.lockAsMember}): only then are the limits and checks exact, and the order
 * stays trip first, then expenses. Not checked here: authorization, and which participants an expense may name
 * (a new one: current members only; an edit may keep or drop former members already on it, not add any). The
 * database refuses participants of another trip, another currency than the trip's, and shares that do not add up
 * (the last only at commit).
 */
@Component
@Transactional(propagation = Propagation.MANDATORY)
public class ExpenseStore {

    /** A per-trip limit of {@link ExpenseLimits} is reached. The transaction is rolled back. */
    static class LimitReachedException extends RuntimeException {
        LimitReachedException() {
            super("A financial limit of the trip is reached.");
        }
    }

    private final ExpenseRepository expenses;
    private final TripParticipantRepository participants;

    ExpenseStore(ExpenseRepository expenses, TripParticipantRepository participants) {
        this.expenses = expenses;
        this.participants = participants;
    }

    /**
     * The user's identity in the trip: the one there already is (also for somebody who left since, and the same
     * one after rejoining), else a new one if they are a member now. Empty otherwise. An existing identity says
     * nothing about membership. No route calls this: they prepare all current members at once.
     */
    Optional<TripParticipant> participantFor(UUID tripId, UUID userId) {
        Optional<TripParticipant> existing = participants.findByUser(tripId, userId);
        if (existing.isPresent()) {
            return existing;
        }
        if (participants.insertForMember(tripId, userId) == 1
                && participants.countByTrip(tripId) > ExpenseLimits.MAX_PARTICIPANTS) {
            throw new LimitReachedException(); // rolls the insert back with the transaction
        }
        return participants.findByUser(tripId, userId);
    }

    /**
     * Inserts the expense with its shares. A second insert with the same trip, creator and client key violates
     * expenses_client_key_key: look the key up first ({@link ExpenseRepository#findByClientKey}), under the lock.
     */
    Expense create(UUID tripId, UUID createdBy, UUID clientKey, ExpenseDraft draft) {
        if (expenses.countLive(tripId) >= ExpenseLimits.MAX_LIVE_EXPENSES
                || expenses.countRecords(tripId) >= ExpenseLimits.MAX_EXPENSE_RECORDS) {
            throw new LimitReachedException();
        }
        Expense saved = expenses.save(new Expense(tripId, createdBy, clientKey, draft));
        insertShares(tripId, saved.getId(), draft);
        return saved;
    }

    /**
     * Replaces a live expense and all its shares, if it is still at {@code version}.
     *
     * @return false, having written nothing, when there is no live expense of that trip, id, version and currency
     */
    boolean replace(UUID tripId, UUID expenseId, int version, ExpenseDraft draft) {
        if (expenses.updateIfUnchanged(tripId, expenseId, version, draft.currency().name(), draft.description(),
                draft.category().name(), draft.amountMinor(), draft.date(), draft.payerId(),
                draft.splitMethod().name(), draft.notes()) != 1) {
            return false;
        }
        expenses.deleteShares(tripId, expenseId);
        insertShares(tripId, expenseId, draft);
        return true;
    }

    /** @return false when there is no such live expense. The row, its shares and its key stay. */
    boolean softDelete(UUID tripId, UUID expenseId, UUID deletedBy) {
        return expenses.softDelete(tripId, expenseId, deletedBy) == 1;
    }

    /** The stored shares of one expense, in participant id order. */
    List<Share> shares(UUID tripId, UUID expenseId) {
        return expenses.shares(tripId, expenseId).stream()
                .map(row -> new Share(row.getParticipantId(), row.getShareMinor()))
                .toList();
    }

    /** The live expenses with their shares, read by ONE statement, as {@link Balances} takes them. */
    List<Balances.Expense> ledger(UUID tripId) {
        Map<UUID, Balances.Expense> byId = new LinkedHashMap<>();
        for (ExpenseRepository.LedgerRow row : expenses.ledger(tripId)) {
            Balances.Expense expense = byId.computeIfAbsent(row.getExpenseId(),
                    id -> new Balances.Expense(row.getPayerId(), row.getAmountMinor(), new ArrayList<>(), false));
            if (row.getParticipantId() != null) {
                expense.shares().add(new Share(row.getParticipantId(), row.getShareMinor()));
            }
        }
        return List.copyOf(byId.values());
    }

    private void insertShares(UUID tripId, UUID expenseId, ExpenseDraft draft) {
        for (Share share : draft.shares()) {
            expenses.insertShare(tripId, expenseId, share.participantId(), share.amountMinor());
        }
    }
}
