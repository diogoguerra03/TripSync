package com.tripsync.expense;

import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Persistence of a trip's settlements, with the contract of {@link ExpenseStore}: every method runs in the caller's
 * transaction, a write needs the trip row lock held by it (only then are the limits exact), and nothing here decides
 * who may do what.
 */
@Component
@Transactional(propagation = Propagation.MANDATORY)
public class SettlementStore {

    private final SettlementRepository settlements;

    SettlementStore(SettlementRepository settlements) {
        this.settlements = settlements;
    }

    Settlement create(UUID tripId, UUID createdBy, UUID clientKey, SettlementDraft draft) {
        if (settlements.countLive(tripId) >= ExpenseLimits.MAX_LIVE_SETTLEMENTS
                || settlements.countRecords(tripId) >= ExpenseLimits.MAX_SETTLEMENT_RECORDS) {
            throw new ExpenseStore.LimitReachedException();
        }
        return settlements.save(new Settlement(tripId, createdBy, clientKey, draft));
    }

    /** @return false when there is no such live settlement. The row and its key stay. */
    boolean softDelete(UUID tripId, UUID settlementId, UUID deletedBy) {
        return settlements.softDelete(tripId, settlementId, deletedBy) == 1;
    }

    /** The live settlements, as {@link Balances} takes them. */
    List<Balances.Settlement> payments(UUID tripId) {
        return settlements.live(tripId).stream()
                .map(s -> new Balances.Settlement(s.getFromId(), s.getToId(), s.getAmountMinor(), false))
                .toList();
    }
}
