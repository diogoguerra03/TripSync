package com.tripsync.planning;

import com.tripsync.planning.CandidateSet.LandmarkCoverage;
import com.tripsync.planning.SuggestionRules.Suggestion;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * A set of suggestions and where it came from (prepared for Phase 12.4; nothing stores or serves it yet).
 *
 * @param suggestions by day, then part of the day; empty only when no candidate of a requested interest exists
 * @param interestsWithoutCandidates requested interests nothing could be offered for: said, never padded
 * @param fewerThanPace there were not enough candidates to fill the pace on every day
 */
public record SuggestionPlan(SuggestionOrigin origin, List<Suggestion> suggestions, LandmarkCoverage landmarkCoverage,
        Set<Interest> interestsWithoutCandidates, boolean fewerThanPace) {

    public SuggestionPlan {
        suggestions = List.copyOf(suggestions);
        interestsWithoutCandidates = Set.copyOf(interestsWithoutCandidates);
    }

    /** Whether the places may lack well known ones: no usable snapshot, or an old one. */
    public boolean landmarksMayBeIncomplete() {
        return landmarkCoverage == LandmarkCoverage.LIMITED || landmarkCoverage == LandmarkCoverage.STALE_SNAPSHOT;
    }

    /**
     * A model's answer as a plan, or empty when it breaks a rule: the caller then uses the deterministic plan. The
     * answer is the one given for {@code SuggestionPolicy.eligible(set, interests)} and {@code days * pace.perDay()}.
     */
    public static Optional<SuggestionPlan> fromModel(String answer, CandidateSet set, Set<Interest> interests, int days,
            Pace pace) {
        CandidateSet eligible = SuggestionPolicy.eligible(set, interests);
        if (eligible.candidates().isEmpty()) {
            return Optional.empty();
        }
        int wanted = days * pace.perDay();
        SuggestionRules.Result result = SuggestionRules.check(answer, eligible, days, wanted);
        if (!result.accepted()
                || SuggestionPolicy.check(result.suggestions(), eligible, interests, days, pace).isPresent()) {
            return Optional.empty();
        }
        return Optional.of(of(SuggestionOrigin.AI, result.suggestions(), eligible, wanted));
    }

    static SuggestionPlan of(SuggestionOrigin origin, List<Suggestion> suggestions, CandidateSet eligible, int wanted) {
        List<Suggestion> ordered = suggestions.stream().sorted(Comparator.comparingInt(Suggestion::day)
                .thenComparing(Suggestion::partOfDay)).toList(); // stable within a part
        return new SuggestionPlan(origin, ordered, eligible.landmarkCoverage(), eligible.interestsWithoutCandidates(),
                suggestions.size() < wanted);
    }
}
