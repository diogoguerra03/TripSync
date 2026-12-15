package com.tripsync.planning;

import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.planning.SuggestionRules.Suggestion;
import com.tripsync.trip.TripDates;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

/**
 * Suggestions of places for up to three days of a trip, for any current member. No model is involved.
 *
 * <p>In order, so that a request that cannot be served costs nothing: membership; the body; the dates against the trip's;
 * only then {@link CandidateService}, which applies the credit and concurrency limits, calls the provider with no
 * transaction open and leaves out what the trip already has. Nothing is locked, written or announced. The trip may
 * change while the places are retrieved or afterwards: whoever applies a suggestion has to check it again then.
 */
@Service
class ItinerarySuggestionService {

    private final ItineraryStops itinerary;
    private final TripParticipation participation;
    private final CandidateService candidates;
    private final ObjectMapper json;
    private final ProposalCodec codec;
    private final ProposalProperties proposals;
    private final SuggestionStrategy strategy = DeterministicSuggestions::suggest;

    ItinerarySuggestionService(ItineraryStops itinerary, TripParticipation participation, CandidateService candidates,
            ObjectMapper json, ProposalCodec codec, ProposalProperties proposals) {
        this.itinerary = itinerary;
        this.participation = participation;
        this.candidates = candidates;
        this.json = json;
        this.codec = codec;
        this.proposals = proposals;
    }

    ItinerarySuggestionResponse suggest(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        // Membership before anything of the request is looked at.
        itinerary.requireMember(caller, tripId);
        ItinerarySuggestionRequest request = ItinerarySuggestionRequest.parse(json, body);
        TripDates trip = participation.datesForMember(caller, tripId);
        for (LocalDate date : request.dates()) {
            if (date.isBefore(trip.startDate()) || date.isAfter(trip.endDate())) {
                throw DayOrderException.invalid("dates", "must be within the trip dates");
            }
        }
        // Read BEFORE the places are retrieved: whatever changes from here on makes the proposal out of date.
        String basis = ItineraryBasis.of(participation.destinationForMember(caller, tripId), trip,
                itinerary.revisions(caller, tripId));
        CandidateSet found;
        try {
            found = candidates.retrieveAvailable(caller, tripId, request.interests(),
                    request.language() == null ? List.of() : List.of(request.language()));
        } catch (CandidateException e) {
            throw ItinerarySuggestionException.of(e);
        }
        SuggestionPlan plan = strategy.suggest(found, request.interests(), request.dates().size(), request.pace());
        return ItinerarySuggestionResponse.of(plan, request.pace(), request.dates(),
                propose(caller, tripId, basis, plan, request.dates()));
    }

    /** The plan sealed for this user and trip; none when there is nothing to apply. */
    private ItinerarySuggestionResponse.ProposalReference propose(UUID caller, UUID tripId, String basis,
            SuggestionPlan plan, List<LocalDate> dates) {
        if (plan.suggestions().isEmpty()) {
            return null;
        }
        List<Proposal.Item> items = new ArrayList<>();
        for (int n = 0; n < plan.suggestions().size(); n++) {
            Suggestion suggestion = plan.suggestions().get(n);
            Candidate place = suggestion.place();
            items.add(new Proposal.Item(ItinerarySuggestionResponse.id(n), dates.get(suggestion.day() - 1),
                    suggestion.partOfDay(), place.interest(), place.subCategory(), place.name(), place.labels(),
                    place.latitude(), place.longitude(), place.source(), place.placeId(), place.attribution(),
                    place.wikidataId()));
        }
        Instant expiresAt = Instant.now().plus(proposals.proposalTtl()).truncatedTo(ChronoUnit.SECONDS);
        String token = codec.seal(new Proposal(UUID.randomUUID(), caller, tripId, expiresAt, basis, items));
        return new ItinerarySuggestionResponse.ProposalReference(token, expiresAt, basis);
    }
}
