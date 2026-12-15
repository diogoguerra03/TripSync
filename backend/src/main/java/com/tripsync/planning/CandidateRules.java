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
 * provider {@code place_id}; the same Wikidata item (QID), whichever provider said it, exactly; the same folded name (or
 * Wikidata label, in any language) within {@value #SAME_PLACE_METERS} m (another place of the same
 * name farther away is another place); and a non-cancelled activity of the trip with the same {@code place_id}, or
 * the same folded name within that distance, or the same folded name when the activity has no position. Different
 * names at the same point stay (a museum inside a palace).
 *
 * <p>Two places are also one when they are of the same sort (both museums, both viewpoints, or both neither), within
 * {@value #SIMILAR_NAME_METERS} m, and their names are the same words once articles, prepositions and a trailing name of
 * the destination city are left out ("Museu Municipal" and "Museu Municipal de Obidos"), at least two words remaining.
 * There is no fuzzy matching: another spelling, word order or an extra word makes another place.
 *
 * <p><b>Score</b> (to order places WITHIN an interest; there is no popularity signal and none is claimed):
 * {@code weight of the best known category of the place + a small bonus for documented metadata + a nearness term},
 * all set by a {@link RankingStrategy}. The weights are an editorial order of the documented categories (UNESCO sites
 * above general sights above...), see {@link #WEIGHTS}. A memorial or artwork with no heritage listing and no Wikipedia
 * or Wikidata link (a plaque, a small statue) is weighed as a minor item; one with either keeps its ordinary weight.
 * The bonuses (a Wikipedia or Wikidata link, a heritage listing, a website) only say that the provider holds more
 * documentation about a place: they are tie-breakers, far smaller than a category step, and prove nothing about
 * popularity or quality. Ties are broken by distance, folded name, place id and position, so the order is total.
 *
 * <p><b>Selection</b>: the interests take turns, best first, until {@code maxCandidates}. Two softer rules shape
 * what each interest offers first, and never remove anything: a sub-category supplies at most 40% of an interest's
 * share (when it has several; a generic label is not a kind and has no share limit), one provider at most two thirds of
 * it (when both have places), a square of the area (a quarter of the radius wide) at most half of it (roughly, when the places
 * lie in several), and a name appears once. What they put back comes after the rest of that interest's places, so a sparse
 * destination keeps every usable place and is not padded, and an interest without places simply gives its turns to
 * the others.
 */
public final class CandidateRules {

    static final double SAME_PLACE_METERS = 150;
    /** The provider's circle and ours are computed alike; this absorbs rounding. */
    static final double RADIUS_TOLERANCE_METERS = 100;
    /** The most of an interest's share one sub-category supplies first. */
    static final double SUB_CATEGORY_SHARE = 0.4;
    private static final double UNKNOWN_CATEGORY_WEIGHT = 0.5;
    /** The page count at which the documentation term is full. */
    static final int FULL_SITELINKS = 100;
    /** How close two places must be for names that differ only in small words or the city's name to be one place. */
    static final double SIMILAR_NAME_METERS = 50;
    /**
     * Labels that say no particular kind of place (the generic sight and museum keys, and the UNESCO designation). The
     * sub-category share does not apply to them: it spreads kinds, and these are not kinds. Every Wikidata sight carries
     * the generic key only, so capping it put them all behind the provider's finer kinds.
     */
    private static final Set<String> NOT_A_KIND = Set.of("tourism.sights", "entertainment.museum", "heritage.unesco");
    /**
     * The most of an interest's share one provider supplies first, when both have places. Only a Wikidata place carries a
     * page count, so ranking alone would crowd the other provider's places (and what only it knows) out of the list.
     */
    static final double SOURCE_SHARE = 2.0 / 3;
    /** The sorts of place that the similar-name rule never mixes. */
    private static final List<String> SORTS = List.of("museum", "viewpoint", "other");
    /** Articles and prepositions of the first destinations' languages (folded). */
    private static final Set<String> SMALL_WORDS = Set.of("the", "an", "of", "de", "da", "do", "das", "dos", "del", "la",
            "le", "les", "el", "il", "lo", "di", "della", "du", "des", "der", "die", "von", "l", "d");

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
            double score, String cell) {
    }

    public record Result(CandidateSet set, int considered, int rejected, int duplicates) {
    }

    /**
     * @param pools one per chosen interest
     * @param known what the trip already has, cancelled activities excluded
     */
    public static Result select(List<Pool> pools, double centreLatitude, double centreLongitude, int radiusMeters,
            List<Known> known, int maxCandidates) {
        return select(pools, centreLatitude, centreLongitude, radiusMeters, known, maxCandidates,
                RankingStrategy.DEFAULT);
    }

    /** As above, with an explicit ranking (for the offline comparison of strategies). */
    public static Result select(List<Pool> pools, double centreLatitude, double centreLongitude, int radiusMeters,
            List<Known> known, int maxCandidates, RankingStrategy strategy) {
        return select(pools, centreLatitude, centreLongitude, radiusMeters, known, maxCandidates, strategy, null);
    }

    /** As above, knowing the destination's city name (for names that only add it). */
    public static Result select(List<Pool> pools, double centreLatitude, double centreLongitude, int radiusMeters,
            List<Known> known, int maxCandidates, RankingStrategy strategy, String city) {
        Map<Interest, Pool> byInterest = new EnumMap<>(Interest.class);
        pools.forEach(pool -> byInterest.put(pool.interest(), pool));
        int considered = 0;
        int rejected = 0;
        int duplicates = 0;

        Index index = new Index(known, city);
        // Before anything is chosen: what the trip has is also known by the other identities its twins carry.
        pools.forEach(pool -> pool.places().forEach(index::learnIdentities));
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
                        place), (int) Math.round(distance / 10.0) * 10, score(place, distance, radiusMeters, strategy),
                        cell(centreLatitude, centreLongitude, place, radiusMeters)));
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
            queues.put(interest, diversify(list, share, namesUsed, strategy.cellShare()));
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
     * Whether any of these places is already the trip's, or is the same place as another of them: the exclusion rule of
     * {@link #select}, applied again to places chosen earlier.
     *
     * @param known what the trip has now, cancelled activities excluded
     */
    static boolean anyTaken(List<Candidate> places, List<Known> known, String city) {
        Index index = new Index(known, city);
        List<Scored> chosen = places.stream().map(c -> new Scored(c.interest(), new FoundPlace(c.name(), c.latitude(),
                c.longitude(), c.placeId(), c.attribution(), c.subCategory() == null ? List.of()
                        : List.of(c.subCategory()), false, false, false, c.source(), c.wikidataId(), c.labels(), 0),
                DestinationRules.fold(c.name()), c.subCategory(), 0, 0, "")).toList();
        chosen.forEach(scored -> index.learnIdentities(scored.place()));
        for (Scored scored : chosen) {
            if (index.seen(scored)) {
                return true;
            }
            index.add(scored);
            // The sort of a place (museum, viewpoint) comes from its categories, which only the generation had; it has
            // applied the similar-name rule among these places already. What the trip has is matched under every sort.
            index.bySimilarName.clear();
        }
        return false;
    }

    /**
     * The interest's places in the order they are offered: first those that keep within the sub-category share and
     * have a name not used yet, then the rest, each part best first.
     */
    private static List<Scored> diversify(List<Scored> ranked, int share, Set<String> namesUsed, double cellShare) {
        int taken = Math.min(share, ranked.size());
        // With one sub-category only there is nothing to diversify: a cap would only reorder what is all alike.
        boolean several = ranked.stream().map(Scored::sub).distinct().count() > 1;
        int cap = several ? Math.max(1, (int) Math.ceil(SUB_CATEGORY_SHARE * taken)) : Integer.MAX_VALUE;
        // The same for the squares of the area: places all in one square are not spread, and a cap would only reorder.
        boolean spread = cellShare < 1 && ranked.stream().map(Scored::cell).distinct().count() > 1;
        int cellCap = spread ? Math.max(1, (int) Math.ceil(cellShare * taken)) : Integer.MAX_VALUE;
        boolean mixed = ranked.stream().map(s -> s.place().source()).distinct().count() > 1;
        int sourceCap = mixed ? Math.max(1, (int) Math.ceil(SOURCE_SHARE * taken - 1e-9)) : Integer.MAX_VALUE;
        Map<com.tripsync.itinerary.PlaceSource, Integer> perSource = new HashMap<>();
        Map<String, Integer> perSub = new HashMap<>();
        Map<String, Integer> perCell = new HashMap<>();
        List<Scored> first = new ArrayList<>();
        List<Scored> later = new ArrayList<>();
        for (Scored scored : ranked) {
            int count = NOT_A_KIND.contains(scored.sub()) ? 0 : perSub.getOrDefault(scored.sub(), 0);
            int inCell = perCell.getOrDefault(scored.cell(), 0);
            int ofSource = perSource.getOrDefault(scored.place().source(), 0);
            if (count < cap && inCell < cellCap && ofSource < sourceCap && !namesUsed.contains(scored.folded())) {
                perSource.put(scored.place().source(), ofSource + 1);
                perSub.put(scored.sub(), count + 1);
                perCell.put(scored.cell(), inCell + 1);
                namesUsed.add(scored.folded());
                first.add(scored);
            } else {
                later.add(scored);
            }
        }
        first.addAll(later);
        return first;
    }

    /** The square of the area, a quarter of the radius wide, that holds the place; north and east of the centre. */
    static String cell(double centreLatitude, double centreLongitude, FoundPlace place, int radiusMeters) {
        double size = Math.max(1, radiusMeters / 4.0);
        double north = distance(centreLatitude, centreLongitude, place.latitude(), centreLongitude)
                * Math.signum(place.latitude() - centreLatitude);
        // The difference wraps at the date line: 179.9 to -179.9 is 0.2 degrees east, not 359.8 west.
        double lonDiff = ((place.longitude() - centreLongitude + 540.0) % 360.0) - 180.0;
        double east = distance(centreLatitude, centreLongitude, centreLatitude, place.longitude()) * Math.signum(lonDiff);
        return (long) Math.floor(north / size) + ":" + (long) Math.floor(east / size);
    }

    private static Candidate candidate(String ref, Scored scored) {
        FoundPlace place = scored.place();
        return new Candidate(ref, place.name(), place.latitude(), place.longitude(), place.placeId(),
                place.attribution(), scored.interest(), scored.sub(), scored.distance(), scored.score(), place.source(),
                place.wikidataId(), place.labels(), place.sitelinks());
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
        return score(place, distanceMeters, radiusMeters, RankingStrategy.DEFAULT);
    }

    static double score(FoundPlace place, double distanceMeters, int radiusMeters, RankingStrategy strategy) {
        double weight = UNKNOWN_CATEGORY_WEIGHT;
        boolean known = false;
        for (String category : place.categories()) {
            Double w = weightOf(category);
            if (w != null && (!known || w > weight)) {
                weight = w;
                known = true;
            }
        }
        if (strategy.demoteMinor() && isMinor(place)) {
            // A minor item weighs at most the minor weight, unless it also has another kind that weighs more (a
            // memorial tag on a castle or a museum does not make it a plaque).
            weight = Math.min(weight, Math.max(strategy.minorWeight(), otherKindWeight(place)));
        }
        double bonus = (place.wikipedia() ? strategy.wikipediaBonus() : 0) + (heritage(place) ? strategy.heritageBonus() : 0)
                + (place.website() ? strategy.websiteBonus() : 0);
        return weight + bonus + sitelinkTerm(place, strategy)
                + strategy.distanceWeight() / (1 + distanceMeters / (radiusMeters / 4.0));
    }

    /** Wikimedia page count, log scaled to 0..1 at {@value #FULL_SITELINKS} pages, times the weight. Untrusted data: capped. */
    private static double sitelinkTerm(FoundPlace place, RankingStrategy strategy) {
        if (strategy.sitelinkWeight() == 0 || place.sitelinks() <= 0) {
            return 0;
        }
        return strategy.sitelinkWeight() * Math.min(1.0, Math.log10(1.0 + place.sitelinks()) / Math.log10(1.0 + FULL_SITELINKS));
    }

    private static boolean heritage(FoundPlace place) {
        return place.heritage() || place.categories().stream().anyMatch(c -> c.equals("heritage") || c.startsWith("heritage."));
    }

    /**
     * A memorial or an artwork (a plaque, a small statue) with no sign that it matters: no heritage listing and no
     * Wikipedia or Wikidata link. A memorial that has either keeps its ordinary weight, so a documented historic
     * monument is not demoted. A UNESCO site is never minor. (An artwork's own kind is not in the weight table and
     * already weighs the unknown-category weight; the demotion matters when it also carries the generic sight kind.)
     */
    private static boolean isMinor(FoundPlace place) {
        boolean memorialOrArtwork = place.categories().stream().anyMatch(CandidateRules::memorialOrArtwork);
        return memorialOrArtwork && !place.wikipedia() && !heritage(place);
    }

    private static boolean memorialOrArtwork(String category) {
        return category.equals("tourism.sights.memorial") || category.startsWith("tourism.sights.memorial.")
                || category.equals("tourism.attraction.artwork") || category.startsWith("tourism.attraction.artwork.");
    }

    /**
     * The best weight of the kinds of a place other than a memorial, an artwork or the generic parents every tourism
     * place lists ({@code tourism}, {@code tourism.sights}, {@code tourism.attraction}); negative when there is none.
     */
    private static double otherKindWeight(FoundPlace place) {
        double best = -1;
        for (String category : place.categories()) {
            if (memorialOrArtwork(category) || category.equals("tourism") || category.equals("tourism.sights")
                    || category.equals("tourism.attraction")) {
                continue;
            }
            Double w = weightOf(category);
            if (w != null && w > best) {
                best = w;
            }
        }
        return best;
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
        private final Map<String, List<double[]>> bySimilarName = new HashMap<>();
        private final Map<String, List<double[]>> bySimilarExisting = new HashMap<>();
        private final String cityWords;

        Index(List<Known> known, String city) {
            cityWords = String.join(" ", words(DestinationRules.fold(city)));
            for (Known activity : known) {
                if (activity.placeId() != null) {
                    existingIds.add(activity.placeId());
                }
                for (String name : new String[] {activity.title(), activity.locationName()}) {
                    String folded = DestinationRules.fold(name);
                    if (folded.isEmpty()) {
                        continue;
                    }
                    if (activity.latitude() != null && activity.longitude() != null) {
                        // An activity has no sort of place, so it is matched against every sort.
                        for (String sort : SORTS) {
                            similarName(sort, folded).ifPresent(similar -> bySimilarExisting
                                    .computeIfAbsent(similar, k -> new ArrayList<>())
                                    .add(new double[] {activity.latitude(), activity.longitude()}));
                        }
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

        /**
         * An activity keeps one provider's id, never the Wikidata item. A place found now that is the trip's, by its id or
         * by its name where the activity is, lends the activity its other id, so that the same place under another name is
         * recognised too. It cannot help when the provider no longer returns the place that links the two.
         */
        void learnIdentities(FoundPlace place) {
            if (place.wikidataId() == null || place.placeId() == null) {
                return;
            }
            // By any of the place's names, a Wikidata label in another language included: the trip may know it as that.
            Set<String> folded = new HashSet<>();
            folded.add(DestinationRules.fold(place.name()));
            place.labels().values().forEach(label -> folded.add(DestinationRules.fold(label)));
            if (existingIds.contains(place.placeId()) || existingIds.contains(place.wikidataId())
                    || folded.stream().anyMatch(name -> near(existingByName.get(name), place, SAME_PLACE_METERS))) {
                existingIds.add(place.placeId());
                existingIds.add(place.wikidataId());
            }
        }

        boolean seen(Scored candidate) {
            FoundPlace place = candidate.place();
            if (place.placeId() != null && (ids.contains(place.placeId()) || existingIds.contains(place.placeId()))) {
                return true;
            }
            // The same Wikidata item, whichever provider said it (exact: no distance, no name).
            if (place.wikidataId() != null && (ids.contains(place.wikidataId()) || existingIds.contains(place.wikidataId()))) {
                return true;
            }
            return names(candidate).stream().anyMatch(name -> existingNamesWithoutPosition.contains(name)
                    || near(byName.get(name), place, SAME_PLACE_METERS)
                    || near(existingByName.get(name), place, SAME_PLACE_METERS))
                    || similarNames(candidate).stream()
                            .anyMatch(name -> near(bySimilarName.get(name), place, SIMILAR_NAME_METERS)
                                    || near(bySimilarExisting.get(name), place, SIMILAR_NAME_METERS));
        }

        void add(Scored candidate) {
            FoundPlace place = candidate.place();
            if (place.placeId() != null) {
                ids.add(place.placeId());
            }
            if (place.wikidataId() != null) {
                ids.add(place.wikidataId());
            }
            for (String name : names(candidate)) {
                byName.computeIfAbsent(name, k -> new ArrayList<>())
                        .add(new double[] {place.latitude(), place.longitude()});
            }
            for (String name : similarNames(candidate)) {
                bySimilarName.computeIfAbsent(name, k -> new ArrayList<>())
                        .add(new double[] {place.latitude(), place.longitude()});
            }
        }

        /** The names without small words and a trailing city name, each with the sort of the place. */
        private Set<String> similarNames(Scored candidate) {
            List<String> categories = candidate.place().categories();
            String sort = categories.contains("entertainment.museum") ? SORTS.get(0)
                    : categories.contains("tourism.attraction.viewpoint") ? SORTS.get(1) : SORTS.get(2);
            Set<String> similar = new HashSet<>();
            for (String name : names(candidate)) {
                similarName(sort, name).ifPresent(similar::add);
            }
            return similar;
        }

        private java.util.Optional<String> similarName(String sort, String folded) {
            // Latin script only: folding loses the vowel signs of other scripts, where two names could then look alike.
            if (folded.codePoints().anyMatch(cp -> Character.isLetter(cp)
                    && Character.UnicodeScript.of(cp) != Character.UnicodeScript.LATIN)) {
                return java.util.Optional.empty();
            }
            String words = String.join(" ", words(folded));
            if (!cityWords.isEmpty() && words.endsWith(" " + cityWords)) {
                String without = words.substring(0, words.length() - cityWords.length() - 1);
                if (without.indexOf(' ') >= 0) {
                    words = without;
                }
            }
            // One word says too little.
            return words.indexOf(' ') >= 0 ? java.util.Optional.of(sort + ":" + words) : java.util.Optional.empty();
        }

        private static List<String> words(String folded) {
            return java.util.Arrays.stream(folded.split(" ")).filter(w -> !w.isEmpty() && !SMALL_WORDS.contains(w)).toList();
        }

        /** The folded name and every folded label: another provider may call the place by its name in another language. */
        private static Set<String> names(Scored candidate) {
            Set<String> names = new HashSet<>();
            names.add(candidate.folded());
            candidate.place().labels().values().forEach(label -> names.add(DestinationRules.fold(label)));
            names.remove("");
            return names;
        }

        private static boolean near(List<double[]> positions, FoundPlace place, double metres) {
            return positions != null && positions.stream().anyMatch(p -> distance(p[0], p[1], place.latitude(),
                    place.longitude()) <= metres);
        }
    }
}
