package com.tripsync.booking;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * The editable state of a booking: what a create builds and what a PATCH is merged into before the rules run on the
 * RESULT. Mutable and package-private on purpose; equality is by content, which is how an update that changes nothing
 * is recognised. Its text reaches no log and no message ({@link #toString} is redacted).
 */
final class BookingDraft {

    BookingCategory category;
    BookingStatus status = BookingStatus.PLANNED;
    String title;
    String provider;
    String confirmationRef;
    LocalDate startDate;
    LocalTime startTime;
    String startZone;
    LocalDate endDate;
    LocalTime endTime;
    String endZone;
    String origin;
    String destination;
    String locationName;
    String address;
    String url;
    String notes;
    UUID activityId;
    UUID expenseId;

    static BookingDraft of(Booking b) {
        BookingDraft d = new BookingDraft();
        d.category = b.getCategory();
        d.status = b.getStatus();
        d.title = b.getTitle();
        d.provider = b.getProvider();
        d.confirmationRef = b.getConfirmationRef();
        d.startDate = b.getStartDate();
        d.startTime = b.getStartTime();
        d.startZone = b.getStartZone();
        d.endDate = b.getEndDate();
        d.endTime = b.getEndTime();
        d.endZone = b.getEndZone();
        d.origin = b.getOrigin();
        d.destination = b.getDestination();
        d.locationName = b.getLocationName();
        d.address = b.getAddress();
        d.url = b.getUrl();
        d.notes = b.getNotes();
        d.activityId = b.getActivityId();
        d.expenseId = b.getExpenseId();
        return d;
    }

    BookingDraft copy() {
        BookingDraft d = new BookingDraft();
        d.category = category;
        d.status = status;
        d.title = title;
        d.provider = provider;
        d.confirmationRef = confirmationRef;
        d.startDate = startDate;
        d.startTime = startTime;
        d.startZone = startZone;
        d.endDate = endDate;
        d.endTime = endTime;
        d.endZone = endZone;
        d.origin = origin;
        d.destination = destination;
        d.locationName = locationName;
        d.address = address;
        d.url = url;
        d.notes = notes;
        d.activityId = activityId;
        d.expenseId = expenseId;
        return d;
    }

    /** Sets one field by its JSON name, with a value the request parser already checked. */
    void set(String field, Object value) {
        switch (field) {
            case "category" -> category = (BookingCategory) value;
            case "status" -> status = (BookingStatus) value;
            case "title" -> title = (String) value;
            case "provider" -> provider = (String) value;
            case "confirmationRef" -> confirmationRef = (String) value;
            case "startDate" -> startDate = (LocalDate) value;
            case "startTime" -> startTime = (LocalTime) value;
            case "startTimeZone" -> startZone = (String) value;
            case "endDate" -> endDate = (LocalDate) value;
            case "endTime" -> endTime = (LocalTime) value;
            case "endTimeZone" -> endZone = (String) value;
            case "origin" -> origin = (String) value;
            case "destination" -> destination = (String) value;
            case "locationName" -> locationName = (String) value;
            case "address" -> address = (String) value;
            case "url" -> url = (String) value;
            case "notes" -> notes = (String) value;
            case "activityId" -> activityId = (UUID) value;
            case "expenseId" -> expenseId = (UUID) value;
            default -> throw new IllegalArgumentException("unknown field");
        }
    }

    private List<Object> state() {
        return java.util.Arrays.asList(category, status, title, provider, confirmationRef, startDate, startTime,
                startZone, endDate, endTime, endZone, origin, destination, locationName, address, url, notes,
                activityId, expenseId);
    }

    @Override
    public boolean equals(Object other) {
        return other instanceof BookingDraft d && Objects.equals(state(), d.state());
    }

    @Override
    public int hashCode() {
        return state().hashCode();
    }

    @Override
    public String toString() {
        return "BookingDraft[redacted]";
    }
}
