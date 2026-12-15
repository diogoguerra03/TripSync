package com.tripsync.planning;

import com.tripsync.itinerary.Place;
import com.tripsync.planning.CandidateSet.LandmarkCoverage;
import com.tripsync.planning.SuggestionRules.PartOfDay;
import com.tripsync.planning.SuggestionRules.Suggestion;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;

/**
 * Suggestions to look at, and the proposal that can apply them. Nothing is stored and nothing was changed; there is no time, price or opening hour, and the
 * part of the day is a preference by kind of place, not a verified one.
 *
 * @param origin who chose: {@code DETERMINISTIC} is fixed rules, never to be presented as AI
 * @param days one per requested date, in calendar order; a day may be empty when there are too few places
 * @param landmarksMayBeIncomplete well known landmarks or museums may be absent
 * @param interestsWithoutCandidates requested interests with no place to offer
 * @param fewerThanRequested there were not enough places to fill the pace on every date
 * @param proposal what applying them needs, or null when nothing is suggested
 */
record ItinerarySuggestionResponse(SuggestionOrigin origin, String pace, List<Day> days,
        LandmarkCoverage landmarkCoverage, boolean landmarksMayBeIncomplete, List<String> interestsWithoutCandidates,
        boolean fewerThanRequested, ProposalReference proposal) {

    /**
     * @param token opaque; sent back to apply suggestions of this answer
     * @param itineraryBasis the state of the trip the suggestions were made for
     */
    record ProposalReference(String token, Instant expiresAt, String itineraryBasis) {

        @Override
        public String toString() {
            return "ProposalReference[redacted]";
        }
    }

    record Day(LocalDate date, List<Item> suggestions) {
    }

    /**
     * @param id of this suggestion within its proposal
     * @param activityCategory the category an activity made from this would have
     * @param labels the place's names by language, empty when its provider gave one name
     * @param location exactly what an activity accepts as its place, credit included
     */
    record Item(String id, PartOfDay partOfDay, String interest, String activityCategory, String name, Map<String, String> labels,
            Place location, String wikidataId) {

        @Override
        public String toString() {
            return "Item[redacted]";
        }
    }

    /** The id of the suggestion at this place of the plan: s1, s2, ... */
    static String id(int index) {
        return "s" + (index + 1);
    }

    static ItinerarySuggestionResponse of(SuggestionPlan plan, Pace pace, List<LocalDate> dates,
            ProposalReference proposal) {
        List<Day> days = new ArrayList<>();
        for (int i = 0; i < dates.size(); i++) {
            int day = i + 1;
            days.add(new Day(dates.get(i), IntStream.range(0, plan.suggestions().size())
                    .filter(n -> plan.suggestions().get(n).day() == day)
                    .mapToObj(n -> item(id(n), plan.suggestions().get(n))).toList()));
        }
        return new ItinerarySuggestionResponse(plan.origin(), pace.wireName(), days, plan.landmarkCoverage(),
                plan.landmarksMayBeIncomplete(),
                plan.interestsWithoutCandidates().stream().sorted().map(Interest::wireName).toList(),
                plan.fewerThanPace(), proposal);
    }

    private static Item item(String id, Suggestion suggestion) {
        Candidate place = suggestion.place();
        return new Item(id, suggestion.partOfDay(), place.interest().wireName(), place.interest().activityCategory(),
                place.name(), place.labels(), new Place(place.latitude(), place.longitude(), place.source(),
                        place.placeId(), place.attribution()),
                place.wikidataId());
    }
}
