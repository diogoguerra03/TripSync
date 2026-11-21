package com.tripsync.trip;

import com.tripsync.user.UserProvisioner;
import java.util.List;
import java.util.UUID;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

/**
 * The owner is always the JWT subject, never a value from the request. No ambient transaction (same
 * policy as the user service): user provisioning and the trip insert are separate short transactions, and
 * the owner row is committed before the trip that references it. The controller validates the request;
 * the database CHECK constraints are the backstop.
 */
@Service
public class TripService {

    private final TripRepository trips;
    private final UserProvisioner users;

    TripService(TripRepository trips, UserProvisioner users) {
        this.trips = trips;
        this.users = users;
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

    /** Same outcome as GET /me for an unusable subject: the generic 401, never a 500. */
    private static UUID subject(Jwt jwt) {
        try {
            return UUID.fromString(jwt.getSubject());
        } catch (RuntimeException e) { // null subject or not a UUID
            throw new BadCredentialsException("Token subject is not a valid user id");
        }
    }
}
