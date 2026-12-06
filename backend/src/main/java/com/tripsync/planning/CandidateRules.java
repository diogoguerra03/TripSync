package com.tripsync.planning;

import com.tripsync.itinerary.ItineraryStops.Known;
import com.tripsync.places.CandidateProvider.FoundPlace;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * From what the provider returned to the candidates a model may choose among. Pure: no provider, no database, no
 * clock, no randomness; the same places in any order give the same candidates.
 *
 * <p><b>Filtering</b>, per place: inside the radius (the provider's circle, with a small tolerance); a name that is a
 * name (not markup, a link, a bare category word or mostly symbols). Coordinates, a name and the provider's credit
 * were already required by the parser.
 *
 * <p><b>Duplicates</b>, walking the interests in table order, each best first, so the first and best stays: the same
 * provider {@code place_id}; the same folded name within {@value #SAME_PLACE_METERS} m (another place of the same
 * name farther away is another place); and a non-cancelled activity of the trip with the same {@code place_id}, or
 * the same folded name within that distance, or the same folded name when the activity has no position. Different
 * names at the same point stay (a museum inside a palace).
 *
 * <p><b>Score</b> (to order places WITHIN an interest; there is no popularity signal and none is claimed):
 * {@code weight of the best known category of the place + 2 / (1 + distance / (radius / 4))}. The weights are an
 * editorial order of the documented categories (UNESCO sites above general sights above...), see {@link #WEIGHTS};
 * the second term prefers places near the centre. Ties are broken by distance, folded name, place id and position, so
 * the order is total.
 *
 * <p><b>Selection</b>: the interests take turns, best first, until {@code maxCandidates}. Two softer rules shape
 * what each interest offers first, and never remove anything: a sub-category supplies at most 40% of an interest's
 * share (when it has several), and a name appears once. What they put back comes after the rest of that interest's places, so a sparse
 * destination keeps every usable place and is not padded, and an interest without places simply gives its turns to
 * the others.
 */
public final class CandidateRules {

    static final double SAME_PLACE_METERS = 150;
    /** The provider's circle and ours are computed alike; this absorbs rounding. */
    static final double RADIUS_TOLERANCE_METERS = 100;
    /** The most of an interest's share one sub-category supplies first. */
    static final double SUB_CATEGORY_SHARE = 0.4;
    private static final double DISTANCE_WEIGHT = 2.0;
    private static final double UNKNOWN_CATEGORY_WEIGHT = 0.5;

    /**
     * Editorial weights of the documented categories (a child category, such as a type of sight, has its parent's
     * weight). Judgements, not data: an order to be checked by the live validation.
     */
    static final Map<String, Double> WEIGHTS = Map.ofEntries(
            Map.entry("heritage.unesco", 3.0),
            Map.entry("tourism.sights", 2.0),
            Map.entry("entertainment.museum", 2.0),
            Map.entry("tourism.attraction.viewpoint", 1.5),
            Map.entry("entertainment.culture.gallery", 1.5),
            Map.entry("natural.protected_area", 1.5),
            Map.entry("beach", 1.5),
            Map.entry("entertainment.culture.arts_centre", 1.0),
            Map.entry("leisure.park", 1.2),
            Map.entry("leisure.park.garden", 1.0),
            Map.entry("commercial.marketplace", 1.2),
            Map.entry("catering.restaurant", 1.0),
            Map.entry("catering.cafe", 0.8),
            Map.entry("catering.bar", 1.0),
            Map.entry("catering.pub", 0.9),
            Map.entry("adult.nightclub", 1.0),
            Map.entry("commercial.shopping_mall", 1.0),
            Map.entry("commercial.department_store", 0.8),
            Map.entry("commercial.gift_and_souvenir", 0.5));

    /** Names that only say what kind of place it is, in the languages of the first destinations, folded. */
    private static final Set<String> CATEGORY_WORDS = Set.copyOf(java.util.Arrays.asList(
            "museum", "museu", "museo", "musee", "museum", "restaurant", "restaurante", "ristorante", "cafe", "bar",
            "pub", "park", "parque", "parc", "parco", "beach", "praia", "plage", "playa", "spiaggia", "strand",
            "garden", "jardim", "jardin", "jardin botanico", "giardino", "garten", "market", "mercado", "marche",
            "mercato", "markt", "shop", "store", "loja", "tienda", "magasin", "negozio", "laden", "mall", "church",
            "igreja", "iglesia", "eglise", "chiesa", "kirche", "viewpoint", "miradouro", "mirador", "belvedere",
            "monument", "monumento", "statue", "estatua", "fountain", "fonte", "fuente", "gallery", "galeria",
            "galerie", "galleria", "nightclub", "club", "disco", "discoteca", "supermarket", "castle", "castelo",
            "castillo", "chateau", "castello", "burg", "palace", "palacio", "palais", "palazzo", "schloss"));

    private CandidateRules() {
    }

    /** What one request for an interest returned. */
    public record Pool(Interest interest, List<FoundPlace> places) {
    }

    private record Scored(Interest interest, FoundPlace place, String folded, String sub, int distance,
            double score) {
    }

    public record Result(CandidateSet set, int considered, int rejected, int duplicates) {
    }

    /**
     * @param pools one per chosen interest
     * @param known what the trip already has, cancelled activities excluded
     */
    public static Result select(List<Pool> pools, double centreLatitude, double centreLongitude, int radiusMeters,
            List<Known> known, int maxCandidates) {
        Map<Interest, Pool> byInterest = new EnumMap<>(Interest.class);
        pools.forEach(pool -> byInterest.put(pool.interest(), pool));
        int considered = 0;
        int rejected = 0;
        int duplicates = 0;

        Index index = new Index(known);
        Map<Interest, List<Scored>> kept = new EnumMap<>(Interest.class);
        for (Interest interest : Interest.values()) {
            Pool pool = byInterest.get(interest);
            if (pool == null) {
                continue;
            }
            List<Scored> ranked = new ArrayList<>();
            for (FoundPlace place : pool.places()) {
                considered++;
                double distance = distance(centreLatitude, centreLongitude, place.latitude(), place.longitude());
                if (distance > radiusMeters + RADIUS_TOLERANCE_METERS || !acceptableName(place.name())) {
                    rejected++;
                    continue;
                }
                ranked.add(new Scored(interest, place, DestinationRules.fold(place.name()), subCategory(interest,
                        place), (int) Math.round(distance / 10.0) * 10, score(place, distance, radiusMeters)));
            }
            ranked.sort(ORDER);
            List<Scored> unique = new ArrayList<>();
            for (Scored candidate : ranked) {
                if (index.seen(candidate)) {
                    duplicates++;
                } else {
                    index.add(candidate);
                    unique.add(candidate);
                }
            }
            kept.put(interest, unique);
        }

        Set<Interest> empty = EnumSet.noneOf(Interest.class);
        Map<Interest, List<Scored>> queues = new EnumMap<>(Interest.class);
        int active = (int) kept.values().stream().filter(list -> !list.isEmpty()).count();
        int share = active == 0 ? 0 : (maxCandidates + active - 1) / active;
        Set<String> namesUsed = new HashSet<>();
        for (Interest interest : Interest.values()) {
            if (!byInterest.containsKey(interest)) {
                continue;
            }
            List<Scored> list = kept.get(interest);
            if (list.isEmpty()) {
                empty.add(interest);
            }
            queues.put(interest, diversify(list, share, namesUsed));
        }

        List<Candidate> chosen = new ArrayList<>();
        Map<Interest, Integer> next = new EnumMap<>(Interest.class);
        boolean more = true;
        while (more && chosen.size() < maxCandidates) {
            more = false;
            for (Map.Entry<Interest, List<Scored>> queue : queues.entrySet()) {
                int at = next.merge(queue.getKey(), 0, Integer::sum);
                if (at < queue.getValue().size() && chosen.size() < maxCandidates) {
                    Scored scored = queue.getValue().get(at);
                    next.put(queue.getKey(), at + 1);
                    chosen.add(candidate("p" + (chosen.size() + 1), scored));
                    more = true;
                }
            }
        }
        return new Result(new CandidateSet(chosen, empty, radiusMeters), considered, rejected, duplicates);
    }

    /**
     * The interest's places in the order they are offered: first those that keep within the sub-category share and
     * have a name not used yet, then the rest, each part best first.
     */
    private static List<Scored> diversify(List<Scored> ranked, int share, Set<String> namesUsed) {
        int taken = Math.min(share, ranked.size());
        // With one sub-category only there is nothing to diversify: a cap would only reorder what is all alike.
        boolean several = ranked.stream().map(Scored::sub).distinct().count() > 1;
        int cap = several ? Math.max(1, (int) Math.ceil(SUB_CATEGORY_SHARE * taken)) : Integer.MAX_VALUE;
        Map<String, Integer> perSub = new HashMap<>();
        List<Scored> first = new ArrayList<>();
        List<Scored> later = new ArrayList<>();
        for (Scored scored : ranked) {
            int count = perSub.getOrDefault(scored.sub(), 0);
            if (count < cap && !namesUsed.contains(scored.folded())) {
                perSub.put(scored.sub(), count + 1);
                namesUsed.add(scored.folded());
                first.add(scored);
            } else {
                later.add(scored);
            }
        }
        first.addAll(later);
        return first;
    }

    private static Candidate candidate(String ref, Scored scored) {
        FoundPlace place = scored.place();
        return new Candidate(ref, place.name(), place.latitude(), place.longitude(), place.placeId(),
                place.attribution(), scored.interest(), scored.sub(), scored.distance(), scored.score());
    }

    private static final Comparator<Scored> ORDER = Comparator
            .comparingDouble(Scored::score).reversed()
            .thenComparingInt(Scored::distance)
            .thenComparing(Scored::folded)
            .thenComparing(s -> s.place().placeId() == null ? "" : s.place().placeId())
            .thenComparingDouble(s -> s.place().latitude())
            .thenComparingDouble(s -> s.place().longitude())
            .thenComparing(s -> s.place().name());

    static double score(FoundPlace place, double distanceMeters, int radiusMeters) {
        double weight = UNKNOWN_CATEGORY_WEIGHT;
        boolean known = false;
        for (String category : place.categories()) {
            Double w = weightOf(category);
            if (w != null && (!known || w > weight)) {
                weight = w;
                known = true;
            }
        }
        return weight + DISTANCE_WEIGHT / (1 + distanceMeters / (radiusMeters / 4.0));
    }

    /** The weight of the longest table key that the category is or is a child of. */
    private static Double weightOf(String category) {
        String best = null;
        for (String key : WEIGHTS.keySet()) {
            if ((category.equals(key) || category.startsWith(key + ".")) && (best == null || key.length() > best.length())) {
                best = key;
            }
        }
        return best == null ? null : WEIGHTS.get(best);
    }

    /** The most specific category of the place that belongs to the interest, else its first category, else the interest. */
    static String subCategory(Interest interest, FoundPlace place) {
        String best = null;
        for (String category : place.categories()) {
            for (String key : interest.categories()) {
                if ((category.equals(key) || category.startsWith(key + ".")) && (best == null
                        || category.length() > best.length() || (category.length() == best.length()
                        && category.compareTo(best) < 0))) {
                    best = category;
                }
            }
        }
        if (best != null) {
            return best;
        }
        return place.categories().isEmpty() ? interest.wireName() : place.categories().stream().sorted().findFirst().get();
    }

    /** A name a person would use for a place: not markup, a link, a bare category word or mostly symbols. */
    static boolean acceptableName(String name) {
        // The parser already cleans names; whatever implementation of the provider is behind, a name that is not one
        // clean line (controls, line breaks, invisible or bidirectional characters, too long) is not used.
        if (name == null || name.isBlank() || !name.equals(com.tripsync.common.TextRules.sanitizeLine(name,
                com.tripsync.itinerary.Place.MAX_LOCATION_NAME))) {
            return false;
        }
        String lower = name.toLowerCase(Locale.ROOT);
        if (name.indexOf('<') >= 0 || name.indexOf('>') >= 0 || name.indexOf('{') >= 0 || name.indexOf('}') >= 0
                || name.indexOf('[') >= 0 || name.indexOf(']') >= 0 || name.indexOf('`') >= 0
                || name.indexOf('\\') >= 0 || name.indexOf('@') >= 0 || lower.contains("://")
                || lower.contains("www.") || lower.contains("http")) {
            return false;
        }
        long letters = name.codePoints().filter(Character::isLetterOrDigit).count();
        long symbols = name.codePoints().filter(cp -> !Character.isWhitespace(cp)).count();
        if (letters < 2 || letters * 2 < symbols) {
            return false;
        }
        return !CATEGORY_WORDS.contains(DestinationRules.fold(name));
    }

    /** Metres on the ground between two points (haversine). */
    static double distance(double lat1, double lon1, double lat2, double lon2) {
        double p1 = Math.toRadians(lat1);
        double p2 = Math.toRadians(lat2);
        double dp = p2 - p1;
        double dl = Math.toRadians(lon2 - lon1);
        double a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
    }

    /** Places kept so far and what the trip already has, for the duplicate checks. */
    private static final class Index {

        private final Set<String> ids = new HashSet<>();
        private final Map<String, List<double[]>> byName = new LinkedHashMap<>();
        private final Set<String> existingIds = new HashSet<>();
        private final Map<String, List<double[]>> existingByName = new HashMap<>();
        private final Set<String> existingNamesWithoutPosition = new HashSet<>();

        Index(List<Known> known) {
            for (Known activity : known) {
                if (activity.placeId() != null) {
                    existingIds.add(activity.placeId());
                }
                for (String name : new String[] {activity.title(), activity.locationName()}) {
                    String folded = DestinationRules.fold(name);
                    if (folded.isEmpty()) {
                        continue;
                    }
                    if (activity.latitude() == null || activity.longitude() == null) {
                        existingNamesWithoutPosition.add(folded);
                    } else {
                        existingByName.computeIfAbsent(folded, k -> new ArrayList<>())
                                .add(new double[] {activity.latitude(), activity.longitude()});
                    }
                }
            }
        }

        boolean seen(Scored candidate) {
            FoundPlace place = candidate.place();
            if (place.placeId() != null && (ids.contains(place.placeId()) || existingIds.contains(place.placeId()))) {
                return true;
            }
            return existingNamesWithoutPosition.contains(candidate.folded())
                    || near(byName.get(candidate.folded()), place) || near(existingByName.get(candidate.folded()), place);
        }

        void add(Scored candidate) {
            FoundPlace place = candidate.place();
            if (place.placeId() != null) {
                ids.add(place.placeId());
            }
            byName.computeIfAbsent(candidate.folded(), k -> new ArrayList<>())
                    .add(new double[] {place.latitude(), place.longitude()});
        }

        private static boolean near(List<double[]> positions, FoundPlace place) {
            return positions != null && positions.stream().anyMatch(p -> distance(p[0], p[1], place.latitude(),
                    place.longitude()) <= SAME_PLACE_METERS);
        }
    }
}
