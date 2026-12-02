package com.tripsync.booking;

import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.UUID;

/**
 * What the booking routes answer. Nothing here carries money. Every value is potentially sensitive and reaches no
 * log: the records print redacted.
 */
public final class BookingResponses {

    private static final DateTimeFormatter HH_MM = DateTimeFormatter.ofPattern("HH:mm");

    private BookingResponses() {
    }

    public record Items(List<Booking> items) {
        @Override
        public String toString() {
            return "BookingItems[redacted]";
        }
    }

    /** The activity a booking points to; null in the booking when there is none (or it was deleted). */
    public record ActivitySummary(UUID id, String title) {
        @Override
        public String toString() {
            return "ActivitySummary[redacted]";
        }
    }

    /** The live expense a booking points to: its id and description only. */
    public record ExpenseSummary(UUID id, String title) {
        @Override
        public String toString() {
            return "ExpenseSummary[redacted]";
        }
    }

    /**
     * Local dates are {@code yyyy-MM-dd}, local times {@code HH:mm}, each with its IANA zone name. {@code
     * durationMinutes} is set only when both endpoints have date, time and zone. {@code expense} is null when there is
     * no link or when the linked expense was deleted; {@code expenseDeleted} tells those apart, and a PATCH with
     * {@code expenseId: null} removes the link. {@code canDelete} is what the caller could do when this was read.
     */
    public record Booking(UUID id, String category, String status, String title, String provider,
            String confirmationRef, String startDate, String startTime, String startTimeZone, String endDate,
            String endTime, String endTimeZone, Long durationMinutes, String origin, String destination,
            String locationName, String address, String url, String notes, ActivitySummary activity,
            ExpenseSummary expense, boolean expenseDeleted, int version, boolean canDelete, Instant createdAt,
            Instant updatedAt) {

        static Booking of(com.tripsync.booking.Booking b, boolean canDelete, BookingRepository.ActivityLink activity,
                BookingRepository.ExpenseLink expense) {
            boolean expenseDeleted = expense != null && expense.getDeleted();
            return new Booking(b.getId(), b.getCategory().name(), b.getStatus().name(), b.getTitle(),
                    b.getProvider(), b.getConfirmationRef(), b.getStartDate() == null ? null : b.getStartDate().toString(),
                    b.getStartTime() == null ? null : HH_MM.format(b.getStartTime()), b.getStartZone(),
                    b.getEndDate() == null ? null : b.getEndDate().toString(),
                    b.getEndTime() == null ? null : HH_MM.format(b.getEndTime()), b.getEndZone(),
                    BookingRules.durationMinutes(b.getStartDate(), b.getStartTime(), b.getStartZone(),
                            b.getEndDate(), b.getEndTime(), b.getEndZone()),
                    b.getOrigin(), b.getDestination(), b.getLocationName(), b.getAddress(), b.getUrl(), b.getNotes(),
                    activity == null ? null : new ActivitySummary(activity.getId(), activity.getTitle()),
                    expense == null || expenseDeleted ? null : new ExpenseSummary(expense.getId(), expense.getTitle()),
                    expenseDeleted, b.getVersion(), canDelete, b.getCreatedAt(), b.getUpdatedAt());
        }

        @Override
        public String toString() {
            return "Booking[redacted]";
        }
    }
}
