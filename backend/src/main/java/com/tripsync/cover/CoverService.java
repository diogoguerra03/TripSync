package com.tripsync.cover;

import com.tripsync.trip.TripCover;
import com.tripsync.trip.TripCovers;
import com.tripsync.trip.TripOwnership;
import com.tripsync.trip.TripResponse;
import com.tripsync.trip.TripService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * Cover photographs of a trip, OWNER only. Always in this order: ownership (outsiders get the usual 404, members
 * 403, and neither costs anything), the body, whether there is a provider, the limits, and only then the provider.
 *
 * <p>Deliberately not transactional: every database step has finished, and released its connection and lock, before
 * a request goes out. Choosing is: nothing to do if the photograph already is the cover; otherwise resolve it by
 * id (nothing of a client is trusted but the id), save it under the trip lock where ownership and the current cover
 * are read again ({@link TripCovers#select}), and only after that has committed, and only if it changed the cover,
 * tell the provider it was chosen.
 *
 * <p>That tracking is attempted once, in the request that saved. If it fails, the cover stays saved, the answer is
 * the saved trip and a warning is logged. It is LOST: there is no retry, no queue and no record to resend from, and
 * choosing the same photograph again sends nothing. It is also lost if the process dies between the commit and the
 * request, or if the commit's own outcome cannot be known. Accepted for the local prototype only.
 */
@Service
public class CoverService {

    private static final Logger log = LoggerFactory.getLogger(CoverService.class);

    /** Each kind of provider failure is logged at most once in this time. */
    private static final Duration LOG_PAUSE = Duration.ofMinutes(1);

    private final TripOwnership ownership;
    private final TripCovers covers;
    private final CoverProvider provider;
    private final CoverThrottle throttle;
    private final ObjectMapper json;
    private final ConcurrentHashMap<CoverProviderException.Category, Instant> logged = new ConcurrentHashMap<>();
    private final Clock clock = Clock.systemUTC();

    CoverService(TripOwnership ownership, TripCovers covers, CoverProvider provider, CoverThrottle throttle,
            ObjectMapper json) {
        this.ownership = ownership;
        this.covers = covers;
        this.provider = provider;
        this.throttle = throttle;
        this.json = json;
    }

    CoverSearchResponse search(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        ownership.requireOwner(caller, tripId);
        CoverRequests.Search request = CoverRequests.search(json, body);
        requireProvider();
        try (CoverThrottle.Reservation reservation = throttle.reserveSearch(caller)) {
            reservation.attempt();
            return CoverSearchResponse.of(provider.search(request.query(), request.page()), request.page());
        } catch (CoverProviderException e) {
            // A search names no photograph, so "not found" or "unusable" say only that the search did not work.
            throw refusal(e.category(), CoverException.unavailable());
        }
    }

    TripResponse select(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        ownership.requireOwner(caller, tripId);
        String photoId = CoverRequests.photoId(json, body);
        Optional<TripResponse> unchanged = covers.ifAlreadySelected(caller, tripId, TripCover.UNSPLASH, photoId);
        if (unchanged.isPresent()) {
            return unchanged.get();
        }
        requireProvider();
        try (CoverThrottle.Reservation reservation = throttle.reserveChoice(caller)) {
            CoverProvider.SelectedPhoto photo;
            try {
                reservation.attempt();
                photo = provider.photo(photoId);
            } catch (CoverProviderException e) {
                boolean gone = e.category() == CoverProviderException.Category.NOT_FOUND
                        || e.category() == CoverProviderException.Category.UNUSABLE_PHOTO;
                throw refusal(e.category(), gone ? CoverException.photoUnavailable() : CoverException.unavailable());
            }
            // Throws without saving (ownership or trip lost meanwhile): then nothing is tracked either.
            TripCovers.Change change = covers.select(caller, tripId, photo.cover());
            if (change.changed()) {
                track(reservation, photo);
            }
            return change.trip();
        }
    }

    /** Needs no provider: a cover can be removed without a key or a network. */
    TripResponse remove(Jwt jwt, UUID tripId) {
        return covers.remove(TripService.subject(jwt), tripId);
    }

    /** After the commit. Nothing it does may turn a saved cover into a failure. */
    private void track(CoverThrottle.Reservation reservation, CoverProvider.SelectedPhoto photo) {
        try {
            reservation.attempt();
            provider.trackDownload(photo.download());
        } catch (RuntimeException e) {
            if (e instanceof CoverProviderException refused
                    && refused.category() == CoverProviderException.Category.RATE_LIMITED) {
                throttle.providerRemaining(0);
            }
            String why = e instanceof CoverProviderException failure
                    ? failure.category().name() : e.getClass().getSimpleName();
            // Every one is logged: each is an event the provider never got. The photo id is public.
            log.warn("Cover saved, but its download tracking was not confirmed and will not be resent: "
                    + "photo={}, category={}", photo.cover().photoId(), why);
        }
    }

    private void requireProvider() {
        if (!provider.available()) {
            throw CoverException.unavailable();
        }
    }

    /** The category only is logged: never the query, the URL, the key or anything the provider sent. */
    private CoverException refusal(CoverProviderException.Category category, CoverException otherwise) {
        report(category);
        if (category == CoverProviderException.Category.RATE_LIMITED) {
            throttle.providerRemaining(0);
            return CoverException.quotaExhausted(Duration.ofHours(1).toSeconds());
        }
        return otherwise;
    }

    private void report(CoverProviderException.Category category) {
        Instant now = clock.instant();
        Instant last = logged.get(category);
        if (last != null && now.isBefore(last.plus(LOG_PAUSE))) {
            return;
        }
        logged.put(category, now);
        switch (category) {
            case KEY_REJECTED, CLIENT_SETUP -> log.error("Cover photo request failed: category={}", category);
            default -> log.warn("Cover photo request failed: category={}", category);
        }
    }
}
