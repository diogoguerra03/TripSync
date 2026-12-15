package com.tripsync.planning;

import com.tripsync.itinerary.ItineraryAdditions;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.itinerary.Place;
import com.tripsync.trip.TripDates;
import com.tripsync.trip.TripDestination;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * Turns selected suggestions of a proposal into activities. No provider and no model is called.
 *
 * <p>Membership without a lock, then the body, then one READ COMMITTED transaction under the trip lock, in this order:
 * an earlier use of the idempotency key (the same request gets the same answer, even after the proposal has expired);
 * the token, its owner and trip; whether it was applied; its expiry; the selection; whether a selected place is already
 * there; whether the trip is as it was; the activity limit. Then every activity, the record and one announcement, or
 * nothing at all.
 */
@Service
public class SuggestionApplicationService {

    private final ItineraryStops itinerary;
    private final ItineraryAdditions additions;
    private final TripParticipation participation;
    private final ProposalCodec codec;
    private final SuggestionApplicationStore store;
    private final ObjectMapper json;
    private final TransactionTemplate writes;

    SuggestionApplicationService(ItineraryStops itinerary, ItineraryAdditions additions,
            TripParticipation participation, ProposalCodec codec, JdbcTemplate jdbc, ObjectMapper json,
            PlatformTransactionManager transactions) {
        this.itinerary = itinerary;
        this.additions = additions;
        this.participation = participation;
        this.codec = codec;
        this.store = new SuggestionApplicationStore(jdbc);
        this.json = json;
        this.writes = new TransactionTemplate(transactions);
        this.writes.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    SuggestionApplicationResponse apply(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        SuggestionApplicationRequest request = SuggestionApplicationRequest.parse(json, body);
        String hash = HexFormat.of().formatHex(ProposalCodec.sha256(
                request.proposalToken() + "\n" + String.join(",", request.suggestionIds())));
        // Before the trip is locked: a repeat is answered, and a token that is not this member's for this trip is
        // refused, without making the other members of the trip wait behind it.
        Optional<SuggestionApplicationStore.Applied> repeated = store.byKey(tripId, caller, request.idempotencyKey());
        if (repeated.isPresent()) {
            return repeat(repeated.get(), hash);
        }
        Proposal proposal = codec.open(request.proposalToken())
                .filter(p -> p.userId().equals(caller) && p.tripId().equals(tripId))
                .orElseThrow(SuggestionApplicationException::invalidProposal);
        return writes.execute(status -> {
            TripDates trip = participation.lockAsMember(caller, tripId);
            // Again under the lock: the same request may have been applied while this one waited.
            Optional<SuggestionApplicationStore.Applied> earlier =
                    store.byKey(tripId, caller, request.idempotencyKey());
            if (earlier.isPresent()) {
                return repeat(earlier.get(), hash);
            }
            if (store.applied(proposal.id())) {
                throw SuggestionApplicationException.alreadyApplied();
            }
            if (!Instant.now().isBefore(proposal.expiresAt())) {
                throw SuggestionApplicationException.expired();
            }
            List<Proposal.Item> selected = selected(proposal, request.suggestionIds());
            TripDestination destination = participation.destinationForMember(caller, tripId);
            if (CandidateRules.anyTaken(selected.stream().map(SuggestionApplicationService::candidate).toList(),
                    itinerary.known(caller, tripId), destination.city())) {
                throw SuggestionApplicationException.duplicatePlace();
            }
            if (!ItineraryBasis.of(destination, trip, itinerary.revisions(caller, tripId)).equals(proposal.basis())) {
                throw SuggestionApplicationException.itineraryChanged();
            }
            List<UUID> ids = additions.append(caller, tripId, trip,
                    selected.stream().map(SuggestionApplicationService::addition).toList());
            List<String> created = new ArrayList<>();
            for (int i = 0; i < ids.size(); i++) {
                created.add(selected.get(i).id() + ":" + ids.get(i));
            }
            SuggestionApplicationStore.Applied applied =
                    new SuggestionApplicationStore.Applied(proposal.id(), hash, String.join(",", created));
            store.record(tripId, caller, request.idempotencyKey(), applied);
            return response(applied);
        });
    }

    private static SuggestionApplicationResponse repeat(SuggestionApplicationStore.Applied earlier, String hash) {
        if (!earlier.requestHash().equals(hash)) {
            throw SuggestionApplicationException.idempotencyConflict();
        }
        return response(earlier);
    }

    /** The chosen items by date and part of the day, ties in the proposal's order: the order they are appended in. */
    private static List<Proposal.Item> selected(Proposal proposal, List<String> ids) {
        List<Proposal.Item> selected = proposal.items().stream().filter(item -> ids.contains(item.id()))
                .sorted(Comparator.comparing(Proposal.Item::date).thenComparing(Proposal.Item::partOfDay)).toList();
        if (selected.size() != ids.size()) {
            throw DayOrderException.invalid("suggestionIds", "has an unknown suggestion");
        }
        return selected;
    }

    private static Candidate candidate(Proposal.Item item) {
        return new Candidate(item.id(), item.name(), item.latitude(), item.longitude(), item.placeId(),
                item.attribution(), item.interest(), item.subCategory(), 0, 0, item.source(), item.wikidataId(),
                item.labels(), 0);
    }

    private static ItineraryAdditions.Addition addition(Proposal.Item item) {
        return new ItineraryAdditions.Addition(item.date(), item.name(), item.interest().activityCategory(),
                new Place(item.latitude(), item.longitude(), item.source(), item.placeId(), item.attribution()));
    }

    private static SuggestionApplicationResponse response(SuggestionApplicationStore.Applied applied) {
        return new SuggestionApplicationResponse(applied.proposalId(), Arrays.stream(applied.activityIds().split(","))
                .map(pair -> pair.split(":", 2))
                .map(pair -> new SuggestionApplicationResponse.Created(pair[0], UUID.fromString(pair[1])))
                .toList());
    }
}
