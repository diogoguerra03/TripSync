package com.tripsync.booking;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripBookings;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * The bookings of a trip. Every current member reads, creates and edits them; deleting one is for the current owner and
 * for its creator while a member. A non-member and a missing trip get the same 404 before the body, a filter or
 * anything of the trip is looked at.
 *
 * <p>Writes follow the checklists': membership checked without a lock, body parsed (every rule that needs no database),
 * then one READ COMMITTED transaction that takes the trip lock through {@link TripParticipation#lockAsMember} and only
 * then reads or writes. So they are serialised with each other, with removal, leaving and deletion of the trip, and
 * with the deletion of an activity and the soft deletion of an expense (which take the same lock first): the version
 * compared, the limit counted and the existence of a link target are those that hold at commit. A link to an
 * activity that is gone is refused (422 {@code activity_not_found}); if the booking itself was changed by that deletion
 * (the database clears its link and moves its version) a stale edit gets 409 with the booking as it is now.
 *
 * <p>Bookings never hold or compute money and nothing here reads an amount.
 */
@Service
public class BookingService {

    static final int MAX_BOOKINGS = 200;

    private final TripParticipation participation;
    private final TripBookings members;
    private final BookingRepository bookings;
    private final ObjectMapper json;
    private final TransactionTemplate writes;
    private final TripChanges changes;
    private final TransactionTemplate snapshot;

    BookingService(TripParticipation participation, TripBookings members, BookingRepository bookings,
            ObjectMapper json, PlatformTransactionManager transactions, TripChanges changes) {
        this.participation = participation;
        this.members = members;
        this.bookings = bookings;
        this.json = json;
        this.changes = changes;
        this.writes = new TransactionTemplate(transactions);
        this.writes.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.snapshot = new TransactionTemplate(transactions);
        this.snapshot.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        this.snapshot.setReadOnly(true);
    }

    /**
     * The trip's bookings (optionally of one category and/or status), in start date, start time, creation, id order
     * with undated and untimed ones last. One snapshot, and a fixed number of statements however many bookings and
     * links there are.
     */
    List<BookingResponses.Booking> list(Jwt jwt, UUID tripId, String categoryFilter, String statusFilter) {
        UUID caller = member(jwt, tripId);
        BookingCategory category = BookingRequests.categoryFilter(categoryFilter);
        BookingStatus status = BookingRequests.statusFilter(statusFilter);
        return snapshot.execute(tx -> {
            boolean owner = members.isOwner(caller, tripId);
            List<Booking> found = bookings.findByTrip(tripId, category == null ? "" : category.name(),
                    status == null ? "" : status.name());
            Map<UUID, BookingRepository.ActivityLink> activities = new HashMap<>();
            Map<UUID, BookingRepository.ExpenseLink> expenses = new HashMap<>();
            if (found.stream().anyMatch(b -> b.getActivityId() != null)) {
                bookings.linkedActivities(tripId).forEach(a -> activities.put(a.getId(), a));
            }
            if (found.stream().anyMatch(b -> b.getExpenseId() != null)) {
                bookings.linkedExpenses(tripId).forEach(e -> expenses.put(e.getId(), e));
            }
            List<BookingResponses.Booking> out = new ArrayList<>(found.size());
            for (Booking b : found) {
                out.add(BookingResponses.Booking.of(b, owner || b.getCreatedBy().equals(caller),
                        activities.get(b.getActivityId()), expenses.get(b.getExpenseId())));
            }
            return out;
        });
    }

    BookingResponses.Booking create(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = member(jwt, tripId);
        BookingDraft draft = BookingRequests.create(json, body).draft();
        return writes.execute(tx -> {
            participation.lockAsMember(caller, tripId);
            if (bookings.countByTrip(tripId) >= MAX_BOOKINGS) {
                throw BookingProblems.bookingLimit();
            }
            requireLinks(tripId, null, draft);
            Booking saved = bookings.save(new Booking(tripId, caller, draft));
            changes.changed(tripId, TripArea.BOOKINGS);
            return respond(tripId, saved.getId(), caller);
        });
    }

    /**
     * Under the lock, in this order: the booking must exist in the trip (404), the version sent must be its version
     * (409 with the booking as it is, also for a change that changes nothing), the RESULTING booking must be valid
     * (422), and a link that changes must point into this trip (422), an expense also to a live one. A change that
     * changes nothing returns the booking as it is, with version and updatedAt untouched. A link left as it is is not
     * checked again, so an expense deleted since stays linked until the client sends {@code expenseId: null}.
     */
    BookingResponses.Booking update(Jwt jwt, UUID tripId, UUID bookingId, byte[] body) {
        UUID caller = member(jwt, tripId);
        BookingRequests.Patch request = BookingRequests.patch(json, body);
        return writes.execute(tx -> {
            participation.lockAsMember(caller, tripId);
            Booking current = bookings.find(tripId, bookingId).orElseThrow(BookingProblems::bookingNotFound);
            if (current.getVersion() != request.version()) {
                throw BookingProblems.bookingChanged(respond(tripId, bookingId, caller));
            }
            BookingDraft before = BookingDraft.of(current);
            BookingDraft after = request.applyTo(before);
            List<Issue> rules = BookingRules.check(after);
            if (!rules.isEmpty()) {
                throw BookingProblems.invalid(rules);
            }
            requireLinks(tripId, before, after);
            if (after.equals(before)) {
                return respond(tripId, bookingId, caller);
            }
            int changed = bookings.updateIfUnchanged(tripId, bookingId, request.version(), after.category.name(),
                    after.status.name(), after.title, after.provider, after.confirmationRef, after.startDate,
                    after.startTime, after.startZone, after.endDate, after.endTime, after.endZone, after.origin,
                    after.destination, after.locationName, after.address, after.url, after.notes, after.activityId,
                    after.expenseId);
            if (changed != 1) {
                throw BookingProblems.bookingChanged(respond(tripId, bookingId, caller)); // cannot happen under the lock
            }
            changes.changed(tripId, TripArea.BOOKINGS);
            return respond(tripId, bookingId, caller);
        });
    }

    /** Hard delete. Who may is decided under the lock; deleting wins over a concurrent edit, which then finds nothing. */
    void delete(Jwt jwt, UUID tripId, UUID bookingId) {
        UUID caller = member(jwt, tripId);
        writes.executeWithoutResult(tx -> {
            participation.lockAsMember(caller, tripId);
            Booking current = bookings.find(tripId, bookingId).orElseThrow(BookingProblems::bookingNotFound);
            if (!current.getCreatedBy().equals(caller) && !members.isOwner(caller, tripId)) {
                throw TripFinances.forbidden();
            }
            if (bookings.delete(tripId, bookingId) != 1) {
                throw BookingProblems.bookingNotFound(); // cannot happen under the lock
            }
            changes.changed(tripId, TripArea.BOOKINGS);
        });
    }

    /**
     * A link that is new or different must name an activity of THIS trip, and a LIVE expense of this trip. An unknown
     * id and another trip's are the same refusal. The composite foreign keys back this up.
     */
    private void requireLinks(UUID tripId, BookingDraft before, BookingDraft after) {
        List<Issue> issues = new ArrayList<>();
        if (after.activityId != null && (before == null || !Objects.equals(before.activityId, after.activityId))
                && bookings.activity(tripId, after.activityId).isEmpty()) {
            issues.add(new Issue("activityId", "activity_not_found", "is not an activity of this trip"));
        }
        if (after.expenseId != null && (before == null || !Objects.equals(before.expenseId, after.expenseId))) {
            var expense = bookings.expense(tripId, after.expenseId);
            if (expense.isEmpty()) {
                issues.add(new Issue("expenseId", "expense_not_found", "is not an expense of this trip"));
            } else if (expense.get().getDeleted()) {
                issues.add(new Issue("expenseId", "expense_deleted", "is an expense that was deleted"));
            }
        }
        if (!issues.isEmpty()) {
            throw BookingProblems.invalid(issues);
        }
    }

    private BookingResponses.Booking respond(UUID tripId, UUID bookingId, UUID caller) {
        Booking b = bookings.find(tripId, bookingId).orElseThrow(BookingProblems::bookingNotFound);
        return BookingResponses.Booking.of(b, members.isOwner(caller, tripId) || b.getCreatedBy().equals(caller),
                b.getActivityId() == null ? null : bookings.activity(tripId, b.getActivityId()).orElse(null),
                b.getExpenseId() == null ? null : bookings.expense(tripId, b.getExpenseId()).orElse(null));
    }

    private UUID member(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        return caller;
    }
}
