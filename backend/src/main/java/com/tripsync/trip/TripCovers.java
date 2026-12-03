package com.tripsync.trip;

import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * The public face of the trip feature for cover photographs: owner only, with the 404/403 rule and the lock order
 * of {@link TripOwnership}. Writes follow the one pattern of the application: check without a lock, lock the trip
 * row, check again, write. A change that changes nothing writes nothing, so {@code updatedAt} stays. Two different
 * covers chosen at once are last-write-wins. Nothing here talks to a provider, so no lock is ever held during an
 * outbound request.
 */
@Component
public class TripCovers {

    /** @param changed whether this call stored a different photograph (committed once the call has returned) */
    public record Change(TripResponse trip, boolean changed) {
    }

    private final TripOwnership ownership;
    private final TripRepository trips;

    private final TripChanges changes;

    TripCovers(TripOwnership ownership, TripRepository trips, TripChanges changes) {
        this.ownership = ownership;
        this.trips = trips;
        this.changes = changes;
    }

    /**
     * The trip as it is, if this photograph already is its cover. No lock: a point in time.
     *
     * @throws TripNotFoundException missing or not a member
     * @throws TripForbiddenException a member that is not the owner
     */
    public Optional<TripResponse> ifAlreadySelected(UUID userId, UUID tripId, String provider, String photoId) {
        ownership.requireOwner(userId, tripId);
        TripView view = read(userId, tripId);
        return isSelected(view, provider, photoId) ? Optional.of(TripResponse.from(view)) : Optional.empty();
    }

    /**
     * Stores the cover, unless that photograph already is it by the time the lock is held.
     *
     * @throws TripNotFoundException missing, deleted meanwhile or not (or no longer) a member
     * @throws TripForbiddenException a member that is not (or no longer) the owner
     */
    @Transactional
    public Change select(UUID userId, UUID tripId, TripCover cover) {
        ownership.requireOwner(userId, tripId);
        ownership.lockAsOwner(userId, tripId);
        TripView view = read(userId, tripId);
        if (isSelected(view, cover.provider(), cover.photoId())) {
            return new Change(TripResponse.from(view), false);
        }
        if (trips.setCoverAsOwner(tripId, userId, cover.provider(), cover.photoId(), cover.imageUrl(),
                cover.photographerName(), cover.photographerUrl(), cover.photoUrl(), cover.altText()) != 1) {
            throw new TripNotFoundException(); // cannot happen under the row lock; never a 500 if it does
        }
        changes.changed(tripId, TripArea.TRIP);
        return new Change(TripResponse.from(read(userId, tripId)), true);
    }

    /**
     * Removes the cover; without one nothing happens.
     *
     * @throws TripNotFoundException missing or not a member
     * @throws TripForbiddenException a member that is not (or no longer) the owner
     */
    @Transactional
    public TripResponse remove(UUID userId, UUID tripId) {
        ownership.requireOwner(userId, tripId);
        ownership.lockAsOwner(userId, tripId);
        TripView view = read(userId, tripId);
        if (view.trip().getCover() == null) {
            return TripResponse.from(view);
        }
        if (trips.clearCoverAsOwner(tripId, userId) != 1) {
            throw new TripNotFoundException(); // cannot happen under the row lock; never a 500 if it does
        }
        changes.changed(tripId, TripArea.TRIP);
        return TripResponse.from(read(userId, tripId));
    }

    private TripView read(UUID userId, UUID tripId) {
        return trips.findAccessible(tripId, userId).orElseThrow(TripNotFoundException::new);
    }

    private static boolean isSelected(TripView view, String provider, String photoId) {
        TripCover current = view.trip().getCover();
        return current != null && Objects.equals(current.provider(), provider)
                && Objects.equals(current.photoId(), photoId);
    }
}
