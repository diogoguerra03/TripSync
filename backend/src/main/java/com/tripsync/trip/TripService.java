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
import org.springframework.transaction.annotation.Transactional;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

/**
 * The owner is always the JWT subject, never a value from the request. No ambient transaction except in
 * {@link #update} (same policy as the user service): user provisioning and the trip insert are separate
 * short transactions, and the owner row is committed before the trip that references it; delete is one
 * statement. {@code update} is the one transactional method, because it must hold the row lock from the
 * read to the write. The controller validates create requests; update validates the merged state here;
 * the database CHECK constraints are the backstop.
 */
@Service
public class TripService {

    private final TripRepository trips;
    private final UserProvisioner users;
    private final Validator validator;

    TripService(TripRepository trips, UserProvisioner users, Validator validator) {
        this.trips = trips;
        this.users = users;
        this.validator = validator;
    }

    /** Creates the caller's user row first if this is their first request (a trip needs its owner). */
    Trip create(Jwt jwt, CreateTripRequest request) {
        users.ensureProvisioned(jwt);
        return trips.save(new Trip(subject(jwt), request.name(), request.destinationCity(),
                request.destinationCountry(), request.startDate(), request.endDate(), request.description()));
    }

    /** Missing and not-owned are the same {@link TripNotFoundException}. */
    Trip get(Jwt jwt, UUID tripId) {
        return trips.findByIdAndOwnerId(tripId, subject(jwt)).orElseThrow(TripNotFoundException::new);
    }

    /** At most {@value TripRepository#LIST_LIMIT} trips (temporary cap, see {@link TripRepository}). */
    List<Trip> list(Jwt jwt) {
        return trips.findTop200ByOwnerIdOrderByStartDateAscIdAsc(subject(jwt));
    }

    /**
     * Partial update. One transaction: the owner's row is locked first (SELECT ... FOR UPDATE), so a
     * non-owner gets the same 404 as for a missing trip before anything about the body is examined (no
     * validation details leak). Then absent keys keep the stored value, the merged state is validated with
     * the same rules as creation, and one UPDATE is issued only if some value really changes (a no-op
     * returns the current trip and leaves updated_at alone).
     *
     * <p>Concurrency: PATCHes of one trip are serialised by the row lock, each merging against the
     * committed state of the previous one, so the date invariant (end not before start, at most 365 days)
     * holds for the stored row whatever the interleaving. Two concurrent changes to the SAME field are
     * last-write-wins; changes to different fields both survive. A DELETE that wins the race makes the
     * waiting PATCH a 404, a PATCH that wins is simply followed by the delete.
     *
     * @throws TripNotFoundException missing or not owned
     * @throws TripValidationException empty patch, or the merged trip is invalid
     */
    @Transactional
    public Trip update(Jwt jwt, UUID tripId, PatchTripRequest patch) {
        UUID owner = subject(jwt);
        Trip current = trips.findForUpdateByIdAndOwnerId(tripId, owner).orElseThrow(TripNotFoundException::new);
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
            return current;
        }
        if (trips.updateOwned(tripId, owner, merged.name(), merged.destinationCity(), merged.destinationCountry(),
                merged.startDate(), merged.endDate(), merged.description()) != 1) {
            throw new TripNotFoundException(); // cannot happen under the row lock; never a 500 if it does
        }
        return trips.findByIdAndOwnerId(tripId, owner).orElseThrow(TripNotFoundException::new);
    }

    /**
     * Deletes the owner's trip with one owner-scoped statement. Missing and not-owned are the same
     * {@link TripNotFoundException}, so a repeated delete is a 404. If a PATCH holds the row lock, the
     * DELETE waits for it, then deletes the committed row.
     */
    void delete(Jwt jwt, UUID tripId) {
        if (trips.deleteOwned(tripId, subject(jwt)) != 1) {
            throw new TripNotFoundException();
        }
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
    private static UUID subject(Jwt jwt) {
        try {
            return UUID.fromString(jwt.getSubject());
        } catch (RuntimeException e) { // null subject or not a UUID
            throw new BadCredentialsException("Token subject is not a valid user id");
        }
    }
}
