package com.tripsync.expense;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * A recorded payment. from and to are financial participants; {@code createdByUserId} is an account. canDelete is
 * what the caller could do when this was read: the deletion checks again.
 */
public record SettlementResponse(UUID id, UUID tripId, String currency, UUID fromParticipantId,
        UUID toParticipantId, long amountMinor, LocalDate date, String note, UUID createdByUserId, Instant createdAt,
        boolean canDelete) {

    public record Items(List<SettlementResponse> items) {
        @Override
        public String toString() {
            return "SettlementItems[redacted]";
        }
    }

    static SettlementResponse of(Settlement settlement, boolean canDelete) {
        return new SettlementResponse(settlement.getId(), settlement.getTripId(), settlement.getCurrency().name(),
                settlement.getFromId(), settlement.getToId(), settlement.getAmountMinor(), settlement.getDate(),
                settlement.getNote(), settlement.getCreatedBy(), settlement.getCreatedAt(), canDelete);
    }

    /** Notes and amounts reach no log. */
    @Override
    public String toString() {
        return "SettlementResponse[redacted]";
    }
}
