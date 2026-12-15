package com.tripsync.planning;

import com.tripsync.planning.SuggestionRules.PartOfDay;
import com.tripsync.planning.SuggestionRules.Suggestion;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Set;

/**
 * The suggestions without a model: the application's default, and what a model would fall back to. Pure and deterministic: the same candidates, interests, days
 * and pace give the same plan, and nothing is requested from anyone. It only chooses among the candidates it is given.
 *
 * <p>It takes the requested interests in turn, each in selection order. The chosen places are then shared among the
 * days as evenly as possible by their direction from their common centre, so that a day's places tend to lie in one part
 * of town; no distance or route is measured and nothing is optimised. Each gets a part of the day that suits its kind. It
 * knows no opening hours and cannot add a landmark that is not among the candidates.
 *
 * <p>This is NOT the baseline of the model evaluation, which stays frozen in the test tree.
 */
public final class DeterministicSuggestions {

    private DeterministicSuggestions() {
    }

    public static SuggestionPlan suggest(CandidateSet set, Set<Interest> interests, int days, Pace pace) {
        if (days < 1 || days > SuggestionRules.MAX_DAYS || interests.isEmpty() || pace == null) {
            throw new IllegalArgumentException("Invalid days, interests or pace");
        }
        CandidateSet eligible = SuggestionPolicy.eligible(set, interests);
        int wanted = days * pace.perDay();
        List<Candidate> chosen = SuggestionPolicy.inTurns(eligible.candidates(), wanted);

        List<List<Candidate>> byDay = byArea(chosen, days);
        List<Suggestion> suggestions = new ArrayList<>();
        for (int day = 0; day < days; day++) {
            List<Candidate> group = byDay.get(day);
            group.sort(Comparator.comparingInt((Candidate c) -> timeRank(c.interest()))); // stable
            PartOfDay[] parts = PartOfDay.values();
            for (int i = 0; i < group.size(); i++) {
                PartOfDay part = parts[i * parts.length / group.size()];
                suggestions.add(new Suggestion(group.get(i), day + 1, suited(group.get(i).interest(), part)));
            }
        }
        return SuggestionPlan.of(SuggestionOrigin.DETERMINISTIC, suggestions, eligible, wanted);
    }

    /**
     * The places cut into {@code days} groups whose sizes differ by one at most, in the order of their direction from
     * the middle of all of them, starting after the widest empty angle. Equal directions keep the selection order.
     */
    private static List<List<Candidate>> byArea(List<Candidate> chosen, int days) {
        double latitude = chosen.stream().mapToDouble(Candidate::latitude).average().orElse(0);
        // Longitudes as differences from the first place's, so that a town on the date line is not torn apart.
        double reference = chosen.isEmpty() ? 0 : chosen.get(0).longitude();
        java.util.function.ToDoubleFunction<Candidate> east = c -> ((c.longitude() - reference + 540) % 360) - 180;
        double longitude = chosen.stream().mapToDouble(east).average().orElse(0);
        double scale = Math.cos(Math.toRadians(latitude));
        java.util.function.ToDoubleFunction<Candidate> angle = c -> Math.atan2(c.latitude() - latitude,
                (east.applyAsDouble(c) - longitude) * scale);
        List<Candidate> around = new ArrayList<>(chosen);
        around.sort(Comparator.comparingDouble(angle)); // stable
        int start = 0;
        double widest = -1;
        for (int i = 0; i < around.size(); i++) {
            double gap = angle.applyAsDouble(around.get(i))
                    - angle.applyAsDouble(around.get((i + around.size() - 1) % around.size()));
            gap = i == 0 ? gap + 2 * Math.PI : gap;
            if (gap > widest) {
                widest = gap;
                start = i;
            }
        }
        Collections.rotate(around, -start);
        List<List<Candidate>> byDay = new ArrayList<>();
        int next = 0;
        for (int day = 0; day < days; day++) {
            int size = around.size() / days + (day < around.size() % days ? 1 : 0);
            byDay.add(new ArrayList<>(around.subList(next, next + size)));
            next += size;
        }
        return byDay;
    }

    private static int timeRank(Interest interest) {
        return switch (interest) {
            case MUSEUMS, NATURE -> 0;
            case SHOPPING -> 1;
            case LANDMARKS -> 2;
            case FOOD -> 3;
            case NIGHTLIFE -> 4;
        };
    }

    /** The part by position, moved where {@link SuggestionPolicy#suits} refuses it. */
    private static PartOfDay suited(Interest interest, PartOfDay part) {
        if (SuggestionPolicy.suits(interest, part)) {
            return part;
        }
        return interest == Interest.NIGHTLIFE ? PartOfDay.EVENING : PartOfDay.AFTERNOON;
    }
}
