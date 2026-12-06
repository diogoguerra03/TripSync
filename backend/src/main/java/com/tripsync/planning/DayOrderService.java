package com.tripsync.planning;

import com.tripsync.itinerary.ItineraryOrdering;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.itinerary.ItineraryStops.DayEntry;
import com.tripsync.planning.DayOrderApplication.Outcome;
import com.tripsync.trip.TripService;
import java.util.List;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * Suggesting and applying an order for one day, for any current member.
 *
 * <p>A suggestion: the day is read in one membership-bound statement, so it is one consistent state; nothing is locked
 * while the order is searched, nothing is written or announced and no provider is asked. It is limited by
 * {@link DayOrderThrottle}. What the day has become by the time the answer arrives is told by its snapshot.
 *
 * <p>Applying: no search. Under the trip lock the snapshot is compared and the order checked
 * ({@link DayOrderRules#application}) before positions are written.
 */
@Service
class DayOrderService {

    private final ItineraryStops itinerary;
    private final ItineraryOrdering ordering;
    private final DayOrderThrottle throttle;
    private final ObjectMapper json;

    DayOrderService(ItineraryStops itinerary, ItineraryOrdering ordering, DayOrderThrottle throttle,
            ObjectMapper json) {
        this.itinerary = itinerary;
        this.ordering = ordering;
        this.throttle = throttle;
        this.json = json;
    }

    DayOrderSuggestion suggest(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        // Membership before anything of the request is looked at.
        itinerary.requireMember(caller, tripId);
        try (DayOrderThrottle.Permit permit = throttle.enter(caller)) {
            DayOrderRequest request = DayOrderRequest.parse(json, body);
            List<DayEntry> day = itinerary.day(caller, tripId, request.date());
            UUID start = request.startActivityId();
            // One answer for an unknown id, another day's, another trip's and one that stays where it is.
            if (start != null && day.stream().noneMatch(a -> a.id().equals(start) && DayOrderRules.canMove(a))) {
                throw DayOrderException.invalid("startActivityId",
                        "is not a planned activity without a time on that day");
            }
            return DayOrderRules.suggest(request.date(), day, start);
        }
    }

    DayOrderApplication apply(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        // As for every write: outsiders are refused before their body is parsed, and never lock.
        itinerary.requireMember(caller, tripId);
        DayOrderApplyRequest request = DayOrderApplyRequest.parse(json, body);
        boolean written = ordering.reorder(caller, tripId, request.date(),
                day -> DayOrderRules.application(day, request.activityIds(), request.snapshot()));
        return new DayOrderApplication(written ? Outcome.APPLIED : Outcome.ALREADY_IN_PLACE);
    }
}
