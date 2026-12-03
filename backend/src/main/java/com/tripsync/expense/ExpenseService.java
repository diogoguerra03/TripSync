package com.tripsync.expense;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * The expenses of a trip. Every current member reads and adds; changing or deleting one is for the current owner
 * and for its creator while a member. A non-member and a missing trip get the same 404 before the body or any
 * expense is looked at.
 *
 * <p>Each write: membership checked without a lock, body parsed, then one READ COMMITTED transaction (V12 requires
 * it) that takes the trip lock first and only then reads what it decides on. So the writes of one trip are
 * serialised with each other and with currency changes, departure, ownership transfer and deletion.
 */
@Service
public class ExpenseService {

    /** @param created false for the replay of a creation already carried out */
    record Created(boolean created, ExpenseResponse expense) {
    }

    private final TripParticipation participation;
    private final TripFinances finances;
    private final ExpenseStore store;
    private final ExpenseRepository expenses;
    private final TripParticipantRepository participants;
    private final CancellationRepository cancellations;
    private final ObjectMapper json;
    private final TransactionTemplate writes;
    private final TripChanges changes;
    private final TransactionTemplate snapshot;

    ExpenseService(TripParticipation participation, TripFinances finances, ExpenseStore store,
            ExpenseRepository expenses, TripParticipantRepository participants,
            CancellationRepository cancellations, ObjectMapper json, PlatformTransactionManager transactions,
            TripChanges changes) {
        this.participation = participation;
        this.finances = finances;
        this.store = store;
        this.expenses = expenses;
        this.participants = participants;
        this.cancellations = cancellations;
        this.json = json;
        this.changes = changes;
        this.writes = Transactions.writes(transactions);
        this.snapshot = Transactions.snapshot(transactions);
    }

    /** The live expenses, newest date first, with their shares: two statements from one snapshot. */
    List<ExpenseResponse> list(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        return snapshot.execute(status -> {
            boolean owner = finances.read(caller, tripId).owner();
            List<Expense> live = expenses.live(tripId);
            Map<UUID, List<Share>> shares = expenses.liveShares(tripId).stream()
                    .collect(Collectors.groupingBy(ExpenseRepository.LiveShareRow::getExpenseId,
                            Collectors.mapping(row -> new Share(row.getParticipantId(), row.getShareMinor()),
                                    Collectors.toList())));
            return live.stream()
                    .map(e -> ExpenseResponse.of(e, shares.getOrDefault(e.getId(), List.of()),
                            owner || e.getCreatedBy().equals(caller)))
                    .toList();
        });
    }

    /**
     * Creates, or answers the replay of a creation. Under the lock the client key is looked up FIRST: a replay of
     * what was already carried out succeeds even if its people have left since, it was edited or the trip is now
     * full. The key is this trip's and this caller's, so nothing of anybody else is ever answered.
     */
    Created create(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        ExpenseRequests.Create request = ExpenseRequests.create(json, body);
        ExpenseDraft draft = request.draft();
        try {
            return writes.execute(status -> {
                TripFinances.State trip = finances.lockAsMember(caller, tripId);
                Expense known = expenses.findByClientKey(tripId, caller, request.clientKey()).orElse(null);
                if (known != null) {
                    if (!known.getCreateFingerprint().equals(draft.fingerprint())) {
                        throw ExpenseProblems.keyMismatch();
                    }
                    if (known.getDeletedAt() != null) {
                        throw ExpenseProblems.notFound(); // never created again with this key
                    }
                    return new Created(false, response(known, true)); // the caller created it
                }
                if (cancellations.exists(tripId, caller, CreationKind.EXPENSE.name(), request.clientKey())) {
                    throw ExpenseProblems.creationCancelled();
                }
                if (!draft.currency().name().equals(trip.currency())) {
                    throw ExpenseProblems.currencyChanged();
                }
                requireNamed(draft, currentMembers(tripId));
                Expense saved = store.create(tripId, caller, request.clientKey(), draft);
                changes.changed(tripId, TripArea.FINANCE); // nothing can be linked to a new expense
                return new Created(true, response(expenses.find(tripId, saved.getId()).orElseThrow(), true));
            });
        } catch (ExpenseStore.LimitReachedException e) {
            throw ExpenseProblems.expenseLimit();
        }
    }

    /**
     * Replaces the whole expense. In this order: it must be a live expense of the trip (404), the caller must own
     * the trip or have created it (403), the currency (409), the version (409, also for a change that changes
     * nothing) and who is named (409). A former member can stay on an expense they were already on, as payer or
     * with a share, but nobody who was not on it can be added unless they are a member now. The client key and the
     * creation fingerprint stay.
     */
    ExpenseResponse update(Jwt jwt, UUID tripId, UUID expenseId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        ExpenseRequests.Replace request = ExpenseRequests.replace(json, body);
        ExpenseDraft draft = request.draft();
        return writes.execute(status -> {
            TripFinances.State trip = finances.lockAsMember(caller, tripId);
            Expense current = live(tripId, expenseId);
            requireMayChange(trip, current, caller);
            if (draft.currency() != current.getCurrency()) {
                throw ExpenseProblems.currencyChanged();
            }
            if (current.getVersion() != request.version()) {
                throw ExpenseProblems.changed();
            }
            List<Share> shares = store.shares(tripId, expenseId);
            Set<UUID> allowed = new HashSet<>(currentMembers(tripId));
            allowed.add(current.getPayerId());
            shares.forEach(share -> allowed.add(share.participantId()));
            requireNamed(draft, allowed);
            if (same(current, shares, draft)) {
                return response(current, true);
            }
            if (!store.replace(tripId, expenseId, request.version(), draft)) {
                throw ExpenseProblems.changed(); // cannot happen under the lock; never overwrite
            }
            changes.changed(tripId, TripArea.expenseEditAreas());
            return response(live(tripId, expenseId), true);
        });
    }

    /** Soft deletion, without a version: deleting wins over a concurrent edit, which then finds nothing. */
    void delete(Jwt jwt, UUID tripId, UUID expenseId) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        writes.executeWithoutResult(status -> {
            TripFinances.State trip = finances.lockAsMember(caller, tripId);
            requireMayChange(trip, live(tripId, expenseId), caller);
            if (!store.softDelete(tripId, expenseId, caller)) {
                throw ExpenseProblems.notFound(); // cannot happen under the lock
            }
            changes.changed(tripId, TripArea.expenseEditAreas());
        });
    }

    private Expense live(UUID tripId, UUID expenseId) {
        return expenses.find(tripId, expenseId).filter(e -> e.getDeletedAt() == null)
                .orElseThrow(ExpenseProblems::notFound);
    }

    private static void requireMayChange(TripFinances.State trip, Expense expense, UUID caller) {
        if (!trip.owner() && !expense.getCreatedBy().equals(caller)) {
            throw TripFinances.forbidden();
        }
    }

    /** The participant ids of the accounts that are members now. Guests (none exist yet) are not. */
    private Set<UUID> currentMembers(UUID tripId) {
        return participants.people(tripId).stream()
                .filter(TripParticipantRepository.Person::getCurrentMember)
                .map(TripParticipantRepository.Person::getParticipantId)
                .collect(Collectors.toSet());
    }

    /** Unknown ids, other trips' ids and people not allowed are all the same refusal. */
    private static void requireNamed(ExpenseDraft draft, Set<UUID> allowed) {
        List<UUID> named = new ArrayList<>(draft.shares().stream().map(Share::participantId).toList());
        named.add(draft.payerId());
        if (!allowed.containsAll(named)) {
            throw ExpenseProblems.notEligible();
        }
    }

    private static boolean same(Expense current, List<Share> shares, ExpenseDraft draft) {
        return current.getDescription().equals(draft.description()) && current.getCategory() == draft.category()
                && current.getAmountMinor() == draft.amountMinor() && current.getDate().equals(draft.date())
                && current.getPayerId().equals(draft.payerId()) && current.getSplitMethod() == draft.splitMethod()
                && java.util.Objects.equals(current.getNotes(), draft.notes()) && shares.equals(draft.shares());
    }

    private ExpenseResponse response(Expense expense, boolean mayChange) {
        return ExpenseResponse.of(expense, store.shares(expense.getTripId(), expense.getId()), mayChange);
    }
}
