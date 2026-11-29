package com.tripsync.expense;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * An expense as stored. {@code payerParticipantId} and the shares name financial participants;
 * {@code createdByUserId} is an account. canEdit and canDelete are what the caller could do when this was read:
 * every write checks again.
 */
public record ExpenseResponse(UUID id, UUID tripId, String currency, String description, String category,
        long amountMinor, LocalDate date, UUID payerParticipantId, String splitMethod, List<ShareResponse> shares,
        String notes, UUID createdByUserId, int version, Instant createdAt, Instant updatedAt, boolean canEdit,
        boolean canDelete) {

    public record ShareResponse(UUID participantId, long amountMinor) {
    }

    public record Items(List<ExpenseResponse> items) {
        @Override
        public String toString() {
            return "ExpenseItems[redacted]";
        }
    }

    static ExpenseResponse of(Expense expense, List<Share> shares, boolean mayChange) {
        return new ExpenseResponse(expense.getId(), expense.getTripId(), expense.getCurrency().name(),
                expense.getDescription(), expense.getCategory().name(), expense.getAmountMinor(), expense.getDate(),
                expense.getPayerId(), expense.getSplitMethod().name(),
                shares.stream().map(s -> new ShareResponse(s.participantId(), s.amountMinor())).toList(),
                expense.getNotes(), expense.getCreatedBy(), expense.getVersion(), expense.getCreatedAt(),
                expense.getUpdatedAt(), mayChange, mayChange);
    }

    /** Descriptions, notes and amounts reach no log. */
    @Override
    public String toString() {
        return "ExpenseResponse[redacted]";
    }
}
