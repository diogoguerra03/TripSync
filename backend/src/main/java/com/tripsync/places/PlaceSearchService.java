package com.tripsync.places;

import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * Place search of a trip, for any current member, OWNER or MEMBER alike. In this order: membership (one read that
 * also gives the destination country; outsiders get the usual 404 and cost nothing), the body, whether there is a
 * provider, the limits, and only then the provider.
 *
 * <p>Deliberately not transactional: the membership read has finished, and released its connection, before the
 * provider is called. Nothing is stored or cached.
 */
@Service
public class PlaceSearchService {

    private static final Logger log = LoggerFactory.getLogger(PlaceSearchService.class);

    private static final Pattern COUNTRY = Pattern.compile("[a-z]{2}");
    /** Autocomplete can fail many times a minute: each kind of failure is logged at most once in this time. */
    private static final Duration LOG_PAUSE = Duration.ofMinutes(1);

    private final TripParticipation participation;
    private final PlaceProvider provider;
    private final PlaceSearchThrottle throttle;
    private final ObjectMapper json;
    private final ConcurrentHashMap<PlaceProviderException.Category, Instant> logged = new ConcurrentHashMap<>();
    private final Clock clock = Clock.systemUTC();

    PlaceSearchService(TripParticipation participation, PlaceProvider provider, PlaceSearchThrottle throttle,
            ObjectMapper json) {
        this.participation = participation;
        this.provider = provider;
        this.throttle = throttle;
        this.json = json;
    }

    PlaceSearchResponse search(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        String country = participation.destinationCountryForMember(caller, tripId);
        PlaceSearchRequest request = PlaceSearchRequest.parse(json, body);
        if (!provider.available()) {
            throw PlaceSearchException.unavailable();
        }
        try (PlaceSearchThrottle.Permit permit = throttle.acquire(caller)) {
            return PlaceSearchResponse.of(provider.search(request.query(), request.language(), bias(country)));
        } catch (PlaceProviderException e) {
            report(e.category());
            throw PlaceSearchException.unavailable();
        }
    }

    private static String bias(String country) {
        String code = country == null ? "" : country.toLowerCase(Locale.ROOT);
        return COUNTRY.matcher(code).matches() ? code : null;
    }

    /** The category only: never the query, the URL, the key or anything the provider sent. */
    private void report(PlaceProviderException.Category category) {
        Instant now = clock.instant();
        Instant last = logged.get(category);
        if (last != null && now.isBefore(last.plus(LOG_PAUSE))) {
            return;
        }
        logged.put(category, now);
        switch (category) {
            case KEY_REJECTED, CLIENT_SETUP -> log.error("Place search failed: category={}", category);
            default -> log.warn("Place search failed: category={}", category);
        }
    }
}
