package com.tripsync.planning;

import com.tripsync.planning.SuggestionRules.PartOfDay;
import com.tripsync.planning.SuggestionRules.Suggestion;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * What a suggestion must satisfy beyond the shape {@link SuggestionRules} checks (prepared for Phase 12.4; nothing calls
 * it from a request yet). Pure. The same rules hold for a model's choice and for the deterministic one.
 *
 * <p>Candidate names are data of an outside source. Nothing here reads them as anything but text, and a request to a model
 * must present them as data (see {@link CandidateSet#modelInput}).
 */
public final class SuggestionPolicy {

    /** The most candidates one request offers: the largest set the compatibility tests of the model used. */
    public static final int MAX_CANDIDATES = 60;

    public enum Violation {
        /** More places in a day than the pace allows. */
        PACE_EXCEEDED,
        /** A day is left empty although there are enough places for every day. */
        EMPTY_DAY,
        /** A requested interest that has candidates has no place, although there was room for each. */
        MISSING_INTEREST,
        /** A place of an interest that was not asked for. */
        UNREQUESTED_INTEREST,
        /** Two suggestions are the same real place. */
        DUPLICATE_PLACE
    }

    private SuggestionPolicy() {
    }

    /**
     * The candidates a request may use: those of a requested interest, each real place once (the first in selection
     * order wins), at most {@value #MAX_CANDIDATES} and taken from the interests in turn. The references are kept.
     * This is the set a model is given and the set its answer is checked against.
     */
    public static CandidateSet eligible(CandidateSet set, Set<Interest> interests) {
        Set<String> refs = new HashSet<>();
        Set<String> places = new HashSet<>();
        List<Candidate> chosen = new ArrayList<>();
        for (Candidate candidate : set.candidates()) {
            // Both identities are asked: one place can come with its provider's id and with its Wikidata item.
            List<String> identities = identities(candidate);
            if (interests.contains(candidate.interest()) && !refs.contains(candidate.ref())
                    && identities.stream().noneMatch(places::contains)) {
                refs.add(candidate.ref());
                places.addAll(identities);
                chosen.add(candidate);
            }
        }
        if (chosen.size() > MAX_CANDIDATES) {
            chosen = inTurns(chosen, MAX_CANDIDATES);
        }
        Set<Interest> without = new LinkedHashSet<>();
        for (Interest interest : Interest.values()) {
            if (interests.contains(interest) && chosen.stream().noneMatch(c -> c.interest() == interest)) {
                without.add(interest);
            }
        }
        return new CandidateSet(chosen, without, set.radiusMeters(), set.landmarkCoverage());
    }

    /** The first {@code count} candidates with the interests taking turns, each interest in its given order. */
    static List<Candidate> inTurns(List<Candidate> candidates, int count) {
        Map<Interest, List<Candidate>> queues = new EnumMap<>(Interest.class);
        candidates.forEach(c -> queues.computeIfAbsent(c.interest(), k -> new ArrayList<>()).add(c));
        // The interest of the earliest candidate goes first.
        List<Interest> order = candidates.stream().map(Candidate::interest).distinct().toList();
        int target = Math.min(count, candidates.size());
        List<Candidate> chosen = new ArrayList<>();
        for (int round = 0; chosen.size() < target; round++) {
            for (Interest interest : order) {
                if (round < queues.get(interest).size() && chosen.size() < target) {
                    chosen.add(queues.get(interest).get(round));
                }
            }
        }
        return chosen;
    }

    static List<String> identities(Candidate candidate) {
        List<String> identities = new ArrayList<>(2);
        if (candidate.wikidataId() != null) {
            identities.add("wd:" + candidate.wikidataId());
        }
        if (candidate.placeId() != null) {
            identities.add(candidate.source() + ":" + candidate.placeId());
        }
        return identities;
    }

    /**
     * Which parts of the day usually suit a kind of place. A preference, NOT a rule of {@link #check}: nothing here knows
     * opening hours, and an answer is not refused for it. The deterministic plan follows it; a prompt that wants a model
     * to follow it has to say so.
     */
    public static boolean suits(Interest interest, PartOfDay part) {
        return switch (interest) {
            case NIGHTLIFE -> part == PartOfDay.EVENING;
            case FOOD -> part != PartOfDay.MORNING;
            case MUSEUMS, NATURE, SHOPPING -> part != PartOfDay.EVENING;
            case LANDMARKS -> true;
        };
    }

    /**
     * The first violation of an answer that already passed {@link SuggestionRules#check} against {@code eligible}.
     */
    public static Optional<Violation> check(List<Suggestion> suggestions, CandidateSet eligible, Set<Interest> interests,
            int days, Pace pace) {
        int[] perDay = new int[days + 1];
        Set<String> places = new HashSet<>();
        for (Suggestion suggestion : suggestions) {
            Candidate place = suggestion.place();
            if (!interests.contains(place.interest())) {
                return Optional.of(Violation.UNREQUESTED_INTEREST);
            }
            if (identities(place).stream().anyMatch(places::contains)) {
                return Optional.of(Violation.DUPLICATE_PLACE);
            }
            places.addAll(identities(place));
            if (++perDay[suggestion.day()] > pace.perDay()) {
                return Optional.of(Violation.PACE_EXCEEDED);
            }
        }
        if (suggestions.size() >= days) {
            for (int day = 1; day <= days; day++) {
                if (perDay[day] == 0) {
                    return Optional.of(Violation.EMPTY_DAY);
                }
            }
        }
        Set<Interest> available = new LinkedHashSet<>();
        eligible.candidates().forEach(c -> available.add(c.interest()));
        Set<Interest> covered = new HashSet<>();
        suggestions.forEach(s -> covered.add(s.place().interest()));
        if (suggestions.size() >= available.size() && !covered.containsAll(available)) {
            return Optional.of(Violation.MISSING_INTEREST);
        }
        return Optional.empty();
    }
}
