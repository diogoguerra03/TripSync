package com.tripsync.trip;

import com.tripsync.user.UserProvisioner;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

/**
 * The owner is always the JWT subject, never a value from the request; every other access decision comes
 * from trip_members through {@link TripAccess} or a membership join (authorization lives here, not in the
 * controller). No ambient transaction except where stated: user provisioning is its own short transaction
 * that commits BEFORE the trip transaction starts (the owner row must exist, and a rolled-back trip must
 * not undo a provisioned user); {@link #create} then inserts the trip and its OWNER membership in one
 * transaction (the database refuses a trip without its owner row); {@link #update} and {@link #delete} are
 * transactional because they must hold the row lock from the role check to the write. The controller
 * validates create requests; update validates the merged state here; the database CHECK constraints are
 * the backstop.
 */
@Service
public class TripService {

    private final TripRepository trips;
    private final TripMemberRepository members;
    private final TripAccess access;
    private final UserProvisioner users;
    private final Validator validator;
    private final TransactionTemplate transaction;
    private final TripChanges changes;

    TripService(TripRepository trips, TripMemberRepository members, TripAccess access, UserProvisioner users,
            Validator validator, TransactionTemplate transaction, TripChanges changes) {
        this.trips = trips;
        this.members = members;
        this.access = access;
        this.users = users;
        this.validator = validator;
        this.transaction = transaction;
        this.changes = changes;
    }

    /**
     * Creates the caller's user row first if this is their first request (a trip needs its owner, and that
     * row is committed before the trip transaction), then inserts the trip and the caller's OWNER membership
     * atomically: if either insert fails, neither is stored.
     */
    TripView create(Jwt jwt, CreateTripRequest request) {
        users.ensureProvisioned(jwt);
        UUID owner = subject(jwt);
        Trip trip = transaction.execute(status -> {
            Trip saved = trips.save(new Trip(owner, request.name(), request.destinationCity(),
                    request.destinationCountry(), request.startDate(), request.endDate(), request.description()));
            members.insertOwner(saved.getId(), owner); // flushes the trip insert first (FK order)
            return saved;
        });
        return new TripView(trip, TripRole.OWNER, 1);
    }

    /** Members only (owner included). Missing and not-a-member are the same {@link TripNotFoundException}. */
    TripView get(Jwt jwt, UUID tripId) {
        return trips.findAccessible(tripId, subject(jwt)).orElseThrow(TripNotFoundException::new);
    }

    /** At most {@value TripRepository#LIST_LIMIT} trips (temporary cap, see {@link TripRepository}). */
    List<TripView> list(Jwt jwt) {
        return trips.findAllAccessible(subject(jwt), Limit.of(TripRepository.LIST_LIMIT));
    }

    /**
     * Partial update, OWNER only. One transaction, in this order, all before anything about the body is
     * examined (so no validation detail leaks to a non-owner):
     *
     * <ol>
     *   <li>membership check without a lock: a non-member gets the 404 of a missing trip and never takes
     *       (or waits for) a lock; a plain MEMBER gets 403;</li>
     *   <li>the trip row is locked (SELECT ... FOR UPDATE), waiting for any concurrent PATCH/DELETE;</li>
     *   <li>the caller's role is read again with a fresh statement under the lock, so a membership change
     *       committed while waiting is honoured (trip deleted meanwhile: 404);</li>
     * </ol>
     *
     * then absent keys keep the stored value, the merged state is validated with the same rules as
     * creation, and one UPDATE is issued only if some value really changes (a no-op returns the current
     * trip and leaves updated_at alone). Lock ordering: trip row, then member rows (see
     * {@link TripRepository}).
     *
     * <p>Concurrency: PATCHes of one trip are serialised by the row lock, each merging against the
     * committed state of the previous one, so the date invariant (end not before start, at most 365 days)
     * holds for the stored row whatever the interleaving. Two concurrent changes to the SAME field are
     * last-write-wins; changes to different fields both survive. A DELETE that wins the race makes the
     * waiting PATCH a 404, a PATCH that wins is simply followed by the delete. Ownership can be transferred
     * ({@link TripMemberService#transferOwnership}) under the same row lock, which is why the role is read
     * again after it: a former owner whose PATCH was waiting gets 403.
     *
     * @throws TripNotFoundException missing or not a member
     * @throws TripForbiddenException a member that is not the owner
     * @throws TripValidationException empty patch, or the merged trip is invalid
     */
    @Transactional
    public TripView update(Jwt jwt, UUID tripId, PatchTripRequest patch) {
        UUID caller = subject(jwt);
        access.requireOwner(caller, tripId);
        trips.lockById(tripId).orElseThrow(TripNotFoundException::new);
        TripView view = trips.findAccessible(tripId, caller).orElseThrow(TripNotFoundException::new);
        new TripMembership(tripId, caller, view.role()).requireOwner();
        Trip current = view.trip();
        if (patch.hasNoFields()) {
            throw TripValidationException.noFields();
        }
        CreateTripRequest merged = new CreateTripRequest(
                patch.has(PatchTripRequest.NAME) ? patch.name() : current.getName(),
                patch.has(PatchTripRequest.DESTINATION_CITY) ? patch.destinationCity() : current.getDestinationCity(),
                patch.has(PatchTripRequest.DESTINATION_COUNTRY)
                        ? patch.destinationCountry() : current.getDestinationCountry(),
                patch.has(PatchTripRequest.START_DATE) ? patch.startDate() : current.getStartDate(),
                patch.has(PatchTripRequest.END_DATE) ? patch.endDate() : current.getEndDate(),
                patch.has(PatchTripRequest.DESCRIPTION) ? patch.description() : current.getDescription());
        validate(merged, patch);
        if (Objects.equals(merged.name(), current.getName())
                && Objects.equals(merged.destinationCity(), current.getDestinationCity())
                && Objects.equals(merged.destinationCountry(), current.getDestinationCountry())
                && Objects.equals(merged.startDate(), current.getStartDate())
                && Objects.equals(merged.endDate(), current.getEndDate())
                && Objects.equals(merged.description(), current.getDescription())) {
            return view;
        }
        boolean datesChange = !Objects.equals(merged.startDate(), current.getStartDate())
                || !Objects.equals(merged.endDate(), current.getEndDate());
        if (trips.updateAsOwner(tripId, caller, merged.name(), merged.destinationCity(), merged.destinationCountry(),
                merged.startDate(), merged.endDate(), merged.description()) != 1) {
            throw new TripNotFoundException(); // cannot happen under the row lock; never a 500 if it does
        }
        changes.changed(tripId, datesChange
                ? new TripArea[] {TripArea.TRIP, TripArea.ITINERARY} : new TripArea[] {TripArea.TRIP});
        return trips.findAccessible(tripId, caller).orElseThrow(TripNotFoundException::new);
    }

    /**
     * Deletes the trip (and its memberships, by cascade), OWNER only. Same order as {@link #update}: role check
     * without a lock (outsiders never lock), trip row lock, role read again, delete.
     *
     * <p>The lock and second check are not optional. The OWNER predicate of the DELETE statement alone is not
     * enough since ownership can be transferred: a DELETE that waits on a transfer's row lock still evaluates
     * its EXISTS on trip_members against the snapshot taken before the wait, so the FORMER owner would delete
     * the trip. A statement issued after the lock sees the committed roles.
     *
     * @throws TripNotFoundException missing, already deleted or not a member
     * @throws TripForbiddenException a member that is not (or no longer) the owner
     */
    @Transactional
    public void delete(Jwt jwt, UUID tripId) {
        UUID caller = subject(jwt);
        access.requireOwner(caller, tripId);
        trips.lockById(tripId).orElseThrow(TripNotFoundException::new);
        access.requireOwner(caller, tripId);
        if (trips.deleteAsOwner(tripId, caller) != 1) {
            throw new TripNotFoundException(); // cannot happen under the row lock; never a 500 if it does
        }
        changes.tripDeleted(tripId);
    }

    /** Same rules as POST. A period conflict is reported on the date the client sent (endDate if both). */
    private void validate(CreateTripRequest merged, PatchTripRequest patch) {
        String periodField = patch.has(PatchTripRequest.START_DATE) && !patch.has(PatchTripRequest.END_DATE)
                ? PatchTripRequest.START_DATE : PatchTripRequest.END_DATE;
        Set<ConstraintViolation<CreateTripRequest>> violations = validator.validate(merged);
        if (violations.isEmpty()) {
            return;
        }
        boolean onStart = PatchTripRequest.START_DATE.equals(periodField);
        List<Map<String, String>> errors = violations.stream()
                .map(v -> {
                    if (v.getConstraintDescriptor().getAnnotation() instanceof ValidTripDates) {
                        String message = onStart
                                ? TripFields.periodProblemOnStartDate(merged.startDate(), merged.endDate())
                                : v.getMessage();
                        return Map.of("field", periodField, "message", message);
                    }
                    return Map.of("field", v.getPropertyPath().toString(), "message", v.getMessage());
                })
                .distinct()
                .sorted(Comparator.comparing((Map<String, String> e) -> e.get("field"))
                        .thenComparing(e -> e.get("message")))
                .toList();
        throw new TripValidationException(errors);
    }

    /** Same outcome as GET /me for an unusable subject: the generic 401, never a 500. */
    public static UUID subject(Jwt jwt) {
        try {
            return UUID.fromString(jwt.getSubject());
        } catch (RuntimeException e) { // null subject or not a UUID
            throw new BadCredentialsException("Token subject is not a valid user id");
        }
    }
}
