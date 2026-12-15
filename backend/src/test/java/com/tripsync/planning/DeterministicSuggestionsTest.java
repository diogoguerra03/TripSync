package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.itinerary.PlaceSource;
import com.tripsync.planning.CandidateSet.LandmarkCoverage;
import com.tripsync.planning.SuggestionPolicy.Violation;
import com.tripsync.planning.SuggestionRules.PartOfDay;
import com.tripsync.planning.SuggestionRules.Suggestion;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class DeterministicSuggestionsTest {

    private static Candidate candidate(int n, Interest interest) {
        return new Candidate("p" + n, "Place " + n, 1, 1, "id" + n, "Credit", interest, "sub", 500, 0);
    }

    private static CandidateSet set(LandmarkCoverage coverage, Interest... interests) {
        List<Candidate> candidates = new ArrayList<>();
        for (Interest interest : interests) {
            candidates.add(candidate(candidates.size() + 1, interest));
        }
        return new CandidateSet(candidates, Set.of(), 8_000, coverage);
    }

    /** The plan written as a model's answer, so that the production shape rules judge it too. */
    private static String answer(List<Suggestion> suggestions) {
        return JsonMapper.builder().build().writeValueAsString(Map.of("suggestions", suggestions.stream()
                .map(s -> Map.of("ref", s.place().ref(), "day", s.day(), "partOfDay", s.partOfDay().wireName()))
                .toList()));
    }

    private static void assertValid(SuggestionPlan plan, CandidateSet set, Set<Interest> interests, int days, Pace pace) {
        CandidateSet eligible = SuggestionPolicy.eligible(set, interests);
        assertThat(plan.origin()).isEqualTo(SuggestionOrigin.DETERMINISTIC);
        assertThat(plan.suggestions()).hasSize(Math.min(days * pace.perDay(), eligible.candidates().size()));
        if (eligible.candidates().isEmpty()) {
            return;
        }
        assertThat(SuggestionRules.check(answer(plan.suggestions()), eligible, days, days * pace.perDay()).problem())
                .isNull();
        assertThat(SuggestionPolicy.check(plan.suggestions(), eligible, interests, days, pace)).isEmpty();
        assertThat(plan.suggestions()).allMatch(s -> SuggestionPolicy.suits(s.place().interest(), s.partOfDay()));
    }

    @Test
    void everyPlanOfManyRandomPoolsIsValidAndRepeatable() {
        Random random = new Random(12_303);
        Interest[] all = Interest.values();
        for (int run = 0; run < 2_000; run++) {
            Interest[] pool = new Interest[random.nextInt(run % 10 == 0 ? 90 : 20)];
            for (int i = 0; i < pool.length; i++) {
                pool[i] = all[random.nextInt(all.length)];
            }
            Set<Interest> interests = EnumSet.of(all[random.nextInt(all.length)], all[random.nextInt(all.length)]);
            int days = 1 + random.nextInt(SuggestionRules.MAX_DAYS);
            Pace pace = Pace.values()[random.nextInt(Pace.values().length)];
            CandidateSet set = set(LandmarkCoverage.SNAPSHOT, pool);

            SuggestionPlan plan = DeterministicSuggestions.suggest(set, interests, days, pace);

            assertValid(plan, set, interests, days, pace);
            assertThat(DeterministicSuggestions.suggest(set, interests, days, pace)).isEqualTo(plan);
        }
    }

    @Test
    void thePaceBoundsEachDayAndEveryRequestedInterestIsThere() {
        Interest[] pool = new Interest[30];
        for (int i = 0; i < pool.length; i++) {
            pool[i] = i < 20 ? Interest.LANDMARKS : i < 25 ? Interest.FOOD : Interest.NIGHTLIFE;
        }
        CandidateSet set = set(LandmarkCoverage.SNAPSHOT, pool);
        Set<Interest> interests = EnumSet.of(Interest.LANDMARKS, Interest.FOOD, Interest.NIGHTLIFE);
        for (Pace pace : Pace.values()) {
            SuggestionPlan plan = DeterministicSuggestions.suggest(set, interests, 3, pace);

            assertValid(plan, set, interests, 3, pace);
            assertThat(plan.suggestions().stream().collect(Collectors.groupingBy(Suggestion::day, Collectors.counting()))
                    .values()).containsOnly((long) pace.perDay());
            assertThat(plan.suggestions()).extracting(s -> s.place().interest()).containsAll(interests);
            assertThat(plan.fewerThanPace()).isFalse();
        }
    }

    @Test
    void aSparsePoolIsUsedOnceAndSaidToBeSparse() {
        CandidateSet set = set(LandmarkCoverage.LIMITED, Interest.MUSEUMS, Interest.NATURE);
        Set<Interest> interests = EnumSet.of(Interest.MUSEUMS, Interest.NATURE, Interest.SHOPPING);

        SuggestionPlan plan = DeterministicSuggestions.suggest(set, interests, 3, Pace.INTENSIVE);

        assertValid(plan, set, interests, 3, Pace.INTENSIVE);
        assertThat(plan.suggestions()).extracting(s -> s.place().ref()).containsExactlyInAnyOrder("p1", "p2");
        assertThat(plan.suggestions()).extracting(Suggestion::day).containsExactly(1, 2);
        assertThat(plan.fewerThanPace()).isTrue();
        assertThat(plan.interestsWithoutCandidates()).containsExactly(Interest.SHOPPING);
        assertThat(plan.landmarksMayBeIncomplete()).isTrue();
    }

    @Test
    void nothingIsOfferedForAnInterestWithoutCandidates() {
        SuggestionPlan plan = DeterministicSuggestions.suggest(set(LandmarkCoverage.NOT_APPLICABLE, Interest.FOOD),
                EnumSet.of(Interest.NIGHTLIFE), 2, Pace.RELAXED);

        assertThat(plan.suggestions()).isEmpty();
        assertThat(plan.interestsWithoutCandidates()).containsExactly(Interest.NIGHTLIFE);
        assertThat(plan.landmarksMayBeIncomplete()).isFalse();
    }

    @Test
    void theSameRealPlaceUnderTwoReferencesIsOfferedOnce() {
        Candidate provider = new Candidate("p1", "A", 1, 1, "geo-1", "Credit", Interest.LANDMARKS, "sub", 500, 0,
                PlaceSource.GEOAPIFY, "Q1", Map.of(), 0);
        Candidate wikidata = new Candidate("p2", "A again", 1, 1, "Q1", "Credit", Interest.LANDMARKS, "sub", 500, 0,
                PlaceSource.WIKIDATA, "Q1", Map.of(), 3);
        CandidateSet set = new CandidateSet(List.of(provider, wikidata), Set.of(), 8_000);

        assertThat(SuggestionPolicy.eligible(set, EnumSet.of(Interest.LANDMARKS)).candidates()).containsExactly(provider);
    }

    @Test
    void placesOnTheSameSideOfTownShareADay() {
        List<Candidate> candidates = new ArrayList<>();
        // West and east alternate in the selection order.
        for (int i = 0; i < 6; i++) {
            candidates.add(new Candidate("p" + (i + 1), "Place " + i, 38.7 + i * 0.0001,
                    -9.15 + (i % 2 == 0 ? -0.05 : 0.05), "id" + i, "Credit", Interest.LANDMARKS, "sub", 500, 0));
        }
        CandidateSet set = new CandidateSet(candidates, Set.of(), 8_000);

        SuggestionPlan plan = DeterministicSuggestions.suggest(set, EnumSet.of(Interest.LANDMARKS), 2, Pace.BALANCED);

        for (int day = 1; day <= 2; day++) {
            int d = day;
            assertThat(plan.suggestions()).filteredOn(s -> s.day() == d)
                    .extracting(s -> s.place().longitude() < -9.15).hasSize(3).containsOnly(
                            plan.suggestions().stream().filter(s -> s.day() == d).findFirst().orElseThrow().place()
                                    .longitude() < -9.15);
        }
    }

    @Test
    void aTownOnTheDateLineIsGroupedLikeAnyOther() {
        List<Candidate> candidates = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            candidates.add(new Candidate("p" + (i + 1), "Place " + i, -16.8 + i * 0.0001, i % 2 == 0 ? 179.95 : -179.95,
                    "id" + i, "Credit", Interest.LANDMARKS, "sub", 500, 0));
        }
        CandidateSet set = new CandidateSet(candidates, Set.of(), 8_000);

        SuggestionPlan plan = DeterministicSuggestions.suggest(set, EnumSet.of(Interest.LANDMARKS), 2, Pace.BALANCED);

        assertThat(plan.suggestions().stream().collect(Collectors.groupingBy(Suggestion::day,
                Collectors.mapping(s -> s.place().longitude(), Collectors.toSet()))).values())
                .allSatisfy(side -> assertThat(side).hasSize(1));
    }

    @Test
    void daysOutsideTheLimitAreRefused() {
        CandidateSet set = set(LandmarkCoverage.SNAPSHOT, Interest.FOOD);
        for (int days : new int[] {0, SuggestionRules.MAX_DAYS + 1}) {
            assertThatThrownBy(() -> DeterministicSuggestions.suggest(set, EnumSet.of(Interest.FOOD), days, Pace.RELAXED))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void aModelAnswerBecomesAPlanOnlyWhenItKeepsEveryRule() {
        CandidateSet set = set(LandmarkCoverage.SNAPSHOT, Interest.LANDMARKS, Interest.LANDMARKS, Interest.FOOD);
        Set<Interest> interests = EnumSet.of(Interest.LANDMARKS, Interest.FOOD);
        List<Candidate> places = set.candidates();
        List<Suggestion> good = List.of(new Suggestion(places.get(0), 1, PartOfDay.MORNING),
                new Suggestion(places.get(2), 1, PartOfDay.EVENING));

        // Two places are wanted of one relaxed day.
        assertThat(SuggestionPlan.fromModel(answer(good), set, interests, 1, Pace.RELAXED)).get()
                .extracting(SuggestionPlan::origin).isEqualTo(SuggestionOrigin.AI);

        List<Suggestion> noFood = List.of(new Suggestion(places.get(0), 1, PartOfDay.MORNING),
                new Suggestion(places.get(1), 1, PartOfDay.EVENING));
        assertThat(SuggestionPlan.fromModel(answer(noFood), set, interests, 1, Pace.RELAXED)).isEmpty();
        assertThat(SuggestionPolicy.check(noFood, set, interests, 1, Pace.RELAXED))
                .contains(Violation.MISSING_INTEREST);
        List<Suggestion> breakfast = List.of(good.get(0), new Suggestion(places.get(2), 1, PartOfDay.MORNING));
        // The part of the day is a preference: a model's answer is not refused for it.
        assertThat(SuggestionPolicy.suits(Interest.FOOD, PartOfDay.MORNING)).isFalse();
        assertThat(SuggestionPlan.fromModel(answer(breakfast), set, interests, 1, Pace.RELAXED)).isPresent();
        List<Suggestion> crowded = List.of(good.get(0), good.get(1), noFood.get(1));
        assertThat(SuggestionPolicy.check(crowded, set, interests, 1, Pace.RELAXED)).contains(Violation.PACE_EXCEEDED);
        assertThat(SuggestionPolicy.check(good, set, interests, 2, Pace.RELAXED)).contains(Violation.EMPTY_DAY);
        assertThat(SuggestionPolicy.check(good, set, EnumSet.of(Interest.FOOD), 1, Pace.RELAXED))
                .contains(Violation.UNREQUESTED_INTEREST);
        assertThat(SuggestionPlan.fromModel("not json", set, interests, 1, Pace.RELAXED)).isEmpty();
    }
}
