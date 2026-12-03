package com.tripsync.expense;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * Payments made outside the application. Every current member reads them. The current owner records one between any
 * two people; another member only one they sent or received. Deleting is for the owner, the creator and the sender
 * or recipient. There is no edit. A non-member and a missing trip get the same 404 before the body or any record is
 * looked at.
 *
 * <p>Writes follow {@link ExpenseService}: one READ COMMITTED transaction that takes the trip lock first, so they
 * are serialised with expense writes, currency changes, departure, ownership transfer and deletion.
 */
@Service
public class SettlementService {

    /** @param created false for the replay of a creation already carried out */
    record Created(boolean created, SettlementResponse settlement) {
    }

    private final TripParticipation participation;
    private final TripFinances finances;
    private final SettlementStore store;
    private final SettlementRepository settlements;
    private final ExpenseStore expenses;
    private final TripParticipantRepository participants;
    private final CancellationRepository cancellations;
    private final ObjectMapper json;
    private final TransactionTemplate writes;
    private final TripChanges changes;
    private final TransactionTemplate snapshot;

    SettlementService(TripParticipation participation, TripFinances finances, SettlementStore store,
            SettlementRepository settlements, ExpenseStore expenses, TripParticipantRepository participants,
            CancellationRepository cancellations, ObjectMapper json, PlatformTransactionManager transactions,
            TripChanges changes) {
        this.participation = participation;
        this.finances = finances;
        this.store = store;
        this.settlements = settlements;
        this.expenses = expenses;
        this.participants = participants;
        this.cancellations = cancellations;
        this.json = json;
        this.changes = changes;
        this.writes = Transactions.writes(transactions);
        this.snapshot = Transactions.snapshot(transactions);
    }

    /** The live settlements, newest date first, from one snapshot with the caller's role. */
    List<SettlementResponse> list(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        return snapshot.execute(status -> {
            boolean owner = finances.read(caller, tripId).owner();
            UUID mine = identity(tripId, caller);
            return settlements.live(tripId).stream()
                    .map(s -> SettlementResponse.of(s, mayDelete(owner, caller, mine, s)))
                    .toList();
        });
    }

    /**
     * Records a payment, or answers the replay of a recording. Under the lock the client key is looked up FIRST: a
     * replay of what was already carried out succeeds even if its people have left or settled since, the caller's
     * role changed or the trip is now full. Then, for a new one: not cancelled, currency, permission, who is named,
     * similar records, capacity.
     */
    Created create(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        ExpenseRequests.NewSettlement request = ExpenseRequests.settlement(json, body);
        SettlementDraft draft = request.draft();
        try {
            return writes.execute(status -> {
                TripFinances.State trip = finances.lockAsMember(caller, tripId);
                Settlement known = settlements.findByClientKey(tripId, caller, request.clientKey()).orElse(null);
                if (known != null) {
                    if (!known.getCreateFingerprint().equals(draft.fingerprint())) {
                        throw ExpenseProblems.paymentKeyMismatch();
                    }
                    if (known.getDeletedAt() != null) {
                        throw ExpenseProblems.settlementNotFound(); // never created again with this key
                    }
                    return new Created(false, SettlementResponse.of(known, true)); // the caller created it
                }
                if (cancellations.exists(tripId, caller, CreationKind.SETTLEMENT.name(), request.clientKey())) {
                    throw ExpenseProblems.creationCancelled();
                }
                if (!draft.currency().name().equals(trip.currency())) {
                    throw ExpenseProblems.currencyChanged();
                }
                if (!trip.owner()) {
                    UUID mine = identity(tripId, caller);
                    if (mine == null || (!mine.equals(draft.fromId()) && !mine.equals(draft.toId()))) {
                        throw TripFinances.forbidden();
                    }
                }
                requireEligible(tripId, draft);
                requireConfirmed(tripId, draft, request.confirmedSimilar());
                Settlement saved = store.create(tripId, caller, request.clientKey(), draft);
                changes.changed(tripId, TripArea.FINANCE);
                return new Created(true,
                        SettlementResponse.of(settlements.find(tripId, saved.getId()).orElseThrow(), true));
            });
        } catch (ExpenseStore.LimitReachedException e) {
            throw ExpenseProblems.settlementLimit();
        }
    }

    /** Soft deletion. There is no version: a settlement never changes. */
    void delete(Jwt jwt, UUID tripId, UUID settlementId) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        writes.executeWithoutResult(status -> {
            TripFinances.State trip = finances.lockAsMember(caller, tripId);
            Settlement current = settlements.find(tripId, settlementId).filter(s -> s.getDeletedAt() == null)
                    .orElseThrow(ExpenseProblems::settlementNotFound);
            if (!mayDelete(trip.owner(), caller, identity(tripId, caller), current)) {
                throw TripFinances.forbidden();
            }
            if (!store.softDelete(tripId, settlementId, caller)) {
                throw ExpenseProblems.settlementNotFound(); // cannot happen under the lock
            }
            changes.changed(tripId, TripArea.FINANCE);
        });
    }

    /**
     * The same two, the same amount and dates at most a day apart may be the same money recorded twice, often by the
     * other person. It is recorded only if the caller names every such live record. Read under the trip lock, so one
     * added meanwhile is seen. Different amounts, or dates further apart, are not noticed.
     */
    private void requireConfirmed(UUID tripId, SettlementDraft draft, Set<UUID> confirmed) {
        List<UUID> unconfirmed = settlements.similar(tripId, draft.fromId(), draft.toId(), draft.amountMinor(),
                        draft.date().minusDays(1), draft.date().plusDays(1)).stream()
                .filter(id -> !confirmed.contains(id))
                .toList();
        if (!unconfirmed.isEmpty()) {
            throw ExpenseProblems.similarSettlement(unconfirmed);
        }
    }

    /** The account's participant id in the trip, or null when it has none. */
    private UUID identity(UUID tripId, UUID userId) {
        return participants.findByUser(tripId, userId).map(TripParticipant::getId).orElse(null);
    }

    private static boolean mayDelete(boolean owner, UUID caller, UUID mine, Settlement settlement) {
        return owner || settlement.getCreatedBy().equals(caller)
                || (mine != null && (mine.equals(settlement.getFromId()) || mine.equals(settlement.getToId())));
    }

    /**
     * Both have to be people of this trip, each a current member or somebody who left and still has a balance. Read
     * under the trip lock, so the balances cannot move before the insert. Unknown ids, other trips' ids and settled
     * former members are all the same refusal.
     */
    private void requireEligible(UUID tripId, SettlementDraft draft) {
        Map<UUID, TripParticipantRepository.Person> people = participants.people(tripId).stream()
                .collect(Collectors.toMap(TripParticipantRepository.Person::getParticipantId, Function.identity()));
        if (!people.containsKey(draft.fromId()) || !people.containsKey(draft.toId())) {
            throw ExpenseProblems.paymentNotEligible();
        }
        List<UUID> former = Stream.of(draft.fromId(), draft.toId())
                .filter(id -> !people.get(id).getCurrentMember())
                .toList();
        if (former.isEmpty()) {
            // The usual case: the whole ledger is not read while everybody waits for the trip lock.
            return;
        }
        Map<UUID, Balances.Balance> balances =
                Balances.of(people.keySet(), expenses.ledger(tripId), store.payments(tripId));
        if (former.stream().anyMatch(id -> balances.get(id).net() == 0)) {
            throw ExpenseProblems.paymentNotEligible();
        }
    }
}
