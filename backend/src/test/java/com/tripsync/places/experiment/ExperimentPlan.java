package com.tripsync.places.experiment;

import com.tripsync.planning.Interest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;

/**
 * THE FROZEN MATRIX of the bounded retrieval experiment (Phase 12.3C.1C, section 8 of the 12.3C.1B report). Pure data:
 * no network, no key. Nothing here is read by the application. Changing anything changes {@link #hash()}, and a run
 * that finds a different hash in its ledger refuses to continue.
 *
 * <p>Destination classes are DECLARED here, in advance, from what the places are (a small walled town against three
 * large cities); they are never derived from how many results a request returned.
 */
public final class ExperimentPlan {

    public static final int MAX_CREDITS = 40;
    public static final int PLANNED_CREDITS = 37;
    public static final int RADIUS_METERS = 8_000;
    /** The measured remaining quota a phase needs on top of its own worst case: the reserve that is never touched. */
    public static final int RESERVE_CREDITS = 300;
    public static final int MIN_REMAINING_CREDITS = MAX_CREDITS + RESERVE_CREDITS;

    /** Declared in advance; used by the evaluation, never inferred from a result count. */
    public enum DestinationClass { LARGE, SPARSE }

    public record City(String label, String name, String country, DestinationClass destinationClass) {
    }

    public enum Variant { L1, L2, L3, L4, QUADRANT, SHOPPING, NIGHTLIFE, MUSEUMS, FOOD, NATURE }

    public enum Bias { PROXIMITY, NONE }

    public enum Quadrant { NE, NW, SE, SW }

    /**
     * One request. {@code quadrant} is null for a circle around the centre; otherwise the filter is the square that
     * bounds that quarter of the circle.
     */
    public record Step(String id, int phase, City city, Variant variant, Interest interest, List<String> categories,
            Bias bias, Quadrant quadrant, int limit) {

        public Step {
            categories = List.copyOf(categories);
        }

        /** What the request can cost at most: one credit per 20 places asked for. */
        public int worstCredits() {
            return (limit + 19) / 20;
        }

        public String fileName() {
            return id + ".json";
        }

        /** The saved answer of the one authorised replacement attempt (never overwrites {@link #fileName()}). */
        public String attemptFileName() {
            return id + "-attempt2.json";
        }
    }

    public static final City PARIS = new City("paris", "Paris", "FR", DestinationClass.LARGE);
    public static final City LISBON = new City("lisbon", "Lisbon", "PT", DestinationClass.LARGE);
    public static final City KYOTO = new City("kyoto", "Kyoto", "JP", DestinationClass.LARGE);
    public static final City OBIDOS = new City("obidos", "Obidos", "PT", DestinationClass.SPARSE);
    public static final List<City> CITIES = List.of(PARIS, LISBON, KYOTO, OBIDOS);

    /** The enumerated landmark kinds: sights without the plain memorial family (all present in the provider's enum). */
    public static final List<String> TARGETED_LANDMARKS = List.of("heritage.unesco", "tourism.sights.square",
            "tourism.sights.place_of_worship", "tourism.sights.monastery", "tourism.sights.city_hall",
            "tourism.sights.tower", "tourism.sights.fort", "tourism.sights.building", "tourism.sights.manor",
            "tourism.sights.castle", "tourism.sights.ruines", "tourism.sights.archaeological_site",
            "tourism.sights.city_gate", "tourism.sights.bridge", "tourism.sights.lighthouse", "tourism.sights.windmill",
            "tourism.sights.battlefield", "tourism.sights.memorial.monument", "tourism.sights.memorial.necropolis",
            "tourism.attraction.viewpoint", "tourism.attraction.fountain");

    private ExperimentPlan() {
    }

    private static Step circle(int phase, City city, Variant variant, Interest interest, List<String> categories,
            Bias bias, int limit) {
        return new Step(city.label() + "-" + name(variant, interest), phase, city, variant, interest, categories, bias,
                null, limit);
    }

    private static String name(Variant variant, Interest interest) {
        return switch (variant) {
            case SHOPPING, NIGHTLIFE, MUSEUMS, FOOD, NATURE -> variant.name().toLowerCase(java.util.Locale.ROOT);
            default -> variant.name();
        };
    }

    private static List<Step> landmarks(int phase, City city, boolean all) {
        List<String> current = Interest.LANDMARKS.categories();
        List<Step> steps = new ArrayList<>();
        steps.add(circle(phase, city, Variant.L1, Interest.LANDMARKS, TARGETED_LANDMARKS, Bias.PROXIMITY, 20));
        if (all) {
            steps.add(circle(phase, city, Variant.L2, Interest.LANDMARKS, current, Bias.NONE, 20));
        }
        steps.add(circle(phase, city, Variant.L3, Interest.LANDMARKS, TARGETED_LANDMARKS, Bias.NONE, 40));
        if (all) {
            steps.add(circle(phase, city, Variant.L4, Interest.LANDMARKS, current, Bias.PROXIMITY, 60));
        }
        return steps;
    }

    private static Step other(int phase, City city, Variant variant, Interest interest) {
        return circle(phase, city, variant, interest, interest.categories(), Bias.PROXIMITY, 20);
    }

    /** The matrix, in execution order. The square-filter requests come last in phase 1: the provider's reading of the
     *  corner order is the one unverified assumption, and it must not endanger the other requests. */
    public static List<Step> steps() {
        List<Step> steps = new ArrayList<>();
        steps.addAll(landmarks(1, PARIS, true));
        steps.add(other(1, PARIS, Variant.SHOPPING, Interest.SHOPPING));
        steps.add(other(1, PARIS, Variant.NIGHTLIFE, Interest.NIGHTLIFE));
        for (Quadrant quadrant : Quadrant.values()) {
            steps.add(new Step(PARIS.label() + "-D-" + quadrant, 1, PARIS, Variant.QUADRANT, Interest.LANDMARKS,
                    TARGETED_LANDMARKS, Bias.PROXIMITY, quadrant, 20));
        }
        steps.addAll(landmarks(2, LISBON, true));
        steps.add(other(2, LISBON, Variant.SHOPPING, Interest.SHOPPING));
        steps.add(other(2, LISBON, Variant.NIGHTLIFE, Interest.NIGHTLIFE));
        steps.add(other(2, LISBON, Variant.MUSEUMS, Interest.MUSEUMS));
        steps.add(other(2, LISBON, Variant.FOOD, Interest.FOOD));
        steps.add(other(2, LISBON, Variant.NATURE, Interest.NATURE));
        steps.addAll(landmarks(3, KYOTO, true));
        steps.add(other(3, KYOTO, Variant.SHOPPING, Interest.SHOPPING));
        steps.add(other(3, KYOTO, Variant.NIGHTLIFE, Interest.NIGHTLIFE));
        steps.addAll(landmarks(4, OBIDOS, false));
        return List.copyOf(steps);
    }

    public static List<Step> phase(int phase) {
        return steps().stream().filter(s -> s.phase() == phase).toList();
    }

    public static int phases() {
        return steps().stream().mapToInt(Step::phase).max().orElse(0);
    }

    public static int worstCredits(List<Step> steps) {
        return steps.stream().mapToInt(Step::worstCredits).sum();
    }

    /** A digest of everything that defines the experiment; stored in the ledger. */
    public static String hash() {
        StringBuilder canonical = new StringBuilder("radius=").append(RADIUS_METERS).append(";max=").append(MAX_CREDITS);
        for (Step s : steps()) {
            canonical.append('|').append(s.id()).append(',').append(s.phase()).append(',').append(s.variant()).append(',')
                    .append(s.interest()).append(',').append(s.categories()).append(',').append(s.bias()).append(',')
                    .append(s.quadrant()).append(',').append(s.limit());
        }
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonical.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
