package com.tripsync.expense;

import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * Settles a creation whose outcome the caller does not know: answers what the key stands for, and if nothing,
 * cancels it. One READ COMMITTED transaction under the trip lock that every creation takes, so either the creation
 * committed first and is answered, or the tombstone does and the creation is refused afterwards. Idempotent. Any
 * current member, and only about their own keys; a non-member and a missing trip get the usual 404, which says
 * nothing about the creation.
 */
@Service
public class CancellationService {

    private final TripParticipation participation;
    private final TripFinances finances;
    private final ExpenseRepository expenses;
    private final SettlementRepository settlements;
    private final CancellationRepository cancellations;
    private final ObjectMapper json;
    private final TransactionTemplate writes;

    CancellationService(TripParticipation participation, TripFinances finances, ExpenseRepository expenses,
            SettlementRepository settlements, CancellationRepository cancellations, ObjectMapper json,
            PlatformTransactionManager transactions) {
        this.participation = participation;
        this.finances = finances;
        this.expenses = expenses;
        this.settlements = settlements;
        this.cancellations = cancellations;
        this.json = json;
        this.writes = Transactions.writes(transactions);
    }

    CancellationResponse cancel(Jwt jwt, UUID tripId, CreationKind kind, byte[] body) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        UUID key = ExpenseRequests.cancellation(json, body);
        return writes.execute(status -> {
            finances.lockAsMember(caller, tripId);
            CancellationResponse recorded = recorded(tripId, caller, kind, key);
            if (recorded != null) {
                return recorded;
            }
            if (!cancellations.exists(tripId, caller, kind.name(), key)) {
                if (cancellations.count(tripId, caller, kind.name()) >= ExpenseLimits.MAX_CANCELLATIONS) {
                    throw ExpenseProblems.cancellationLimit();
                }
                cancellations.insert(tripId, caller, kind.name(), key);
            }
            return new CancellationResponse(CancellationResponse.Outcome.CANCELLED, null);
        });
    }

    private CancellationResponse recorded(UUID tripId, UUID caller, CreationKind kind, UUID key) {
        return switch (kind) {
            case EXPENSE -> expenses.findByClientKey(tripId, caller, key)
                    .map(e -> found(e.getId(), e.getDeletedAt() != null))
                    .orElse(null);
            case SETTLEMENT -> settlements.findByClientKey(tripId, caller, key)
                    .map(s -> found(s.getId(), s.getDeletedAt() != null))
                    .orElse(null);
        };
    }

    private static CancellationResponse found(UUID id, boolean deleted) {
        return new CancellationResponse(
                deleted ? CancellationResponse.Outcome.DELETED : CancellationResponse.Outcome.RECORDED, id);
    }
}
