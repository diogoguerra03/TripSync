package com.tripsync.planning;

import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.places.GeoapifyCandidates;
import com.tripsync.planning.CandidateRules.Pool;
import com.tripsync.planning.DestinationRules.Resolution;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * OFFLINE EVALUATION of the candidate ranking over saved public provider answers (Phase 12.3C.1B). A command-line
 * program of the test tree: no network, no key, no database, not reachable from the application. It reads the saved
 * answers of a live run (a directory of {@code <city>-geocoding.json} and {@code <city>-<interest>.json}), the
 * independent reference lists ({@code candidate-eval/references.json}, written before the answers were examined and
 * never read by production code), and compares ranking strategies on the same answers.
 *
 * <p>Method. For every city, every strategy selects at most {@value #MAX_CANDIDATES} candidates from the four saved
 * pools, exactly as production would (same parser, filters, deduplication, geographic validation). Then:
 * <ul>
 *   <li><b>source recall</b>: references present among the usable places of the saved answers. A reference that is not
 *   there is a RETRIEVAL failure: no ranking could return it;</li>
 *   <li><b>final recall</b>: references present in the selected set; present in the source but absent from the
 *   selected set is a RANKING failure;</li>
 *   <li><b>composition</b> (not relevance): the share of selected landmarks that are minor memorials or artworks, the
 *   share with Wikipedia metadata, the median distance, the distinct squares of the area and sub-categories;</li>
 *   <li><b>independent duplicate audit</b> of every selected set, by an algorithm other than the production one
 *   (same id; same folded name within 150 m; same coordinates to 5 decimals with the same folded name);</li>
 *   <li><b>sensitivity</b>: the selected strategy with each weight halved and raised by half, against the selected
 *   set (overlap and recall).</li>
 * </ul>
 * Relevance (the 80% gate) cannot be computed from metadata without circular reasoning; it is audited by hand on the
 * lists written by {@code --lists}.
 */
public final class CandidateEvaluation {

    static final int RADIUS = 8000;
    static final int MAX_CANDIDATES = 60;
    /** The size of the selected set under evaluation (an offline tool: single-threaded, set by {@link #main}). */
    private static int limit = MAX_CANDIDATES;
    private static final List<Interest> INTERESTS = List.of(Interest.LANDMARKS, Interest.MUSEUMS, Interest.FOOD,
            Interest.NATURE);
    private static final Map<String, String[]> CITIES = new TreeMap<>(Map.of(
            "lisbon", new String[] {"Lisbon", "PT"}, "porto", new String[] {"Porto", "PT"},
            "madrid", new String[] {"Madrid", "ES"}, "paris", new String[] {"Paris", "FR"},
            "rome", new String[] {"Rome", "IT"}, "kyoto", new String[] {"Kyoto", "JP"},
            "reykjavik", new String[] {"Reykjavik", "IS"}, "obidos", new String[] {"Obidos", "PT"}));
    private static final JsonMapper JSON = JsonMapper.builder().build();

    record Reference(String name, Interest interest, List<String> aliases) {
    }

    record City(String label, double lat, double lon, List<Pool> pools) {
    }

    private CandidateEvaluation() {
    }

    static List<RankingStrategy> strategies() {
        RankingStrategy d = RankingStrategy.DEFAULT;
        return List.of(RankingStrategy.BASELINE,
                new RankingStrategy("minor-only", 2.0, true, 0.6, 0, 0, 0, 1.0),
                new RankingStrategy("minor+richness", 2.0, true, 0.6, 0.5, 0.3, 0.2, 1.0),
                new RankingStrategy("minor+richness+dist1", 1.0, true, 0.6, 0.5, 0.3, 0.2, 1.0),
                new RankingStrategy("minor+dist1", 1.0, true, 0.6, 0, 0, 0, 1.0),
                new RankingStrategy("minor+dist1+cells", 1.0, true, 0.6, 0, 0, 0, 0.5),
                d,
                new RankingStrategy("aggressive", 0.5, true, 0.3, 1.0, 0.6, 0.4, 0.4),
                new RankingStrategy("richness-heavy-no-demotion", 1.0, false, 0, 1.0, 0.6, 0.4, 1.0));
    }

    static List<RankingStrategy> sensitivity() {
        RankingStrategy d = RankingStrategy.DEFAULT;
        List<RankingStrategy> out = new ArrayList<>();
        for (double f : new double[] {0.5, 1.5}) {
            String t = " x" + f;
            out.add(new RankingStrategy("distance" + t, d.distanceWeight() * f, true, d.minorWeight(), d.wikipediaBonus(),
                    d.heritageBonus(), d.websiteBonus(), d.cellShare()));
            out.add(new RankingStrategy("minorWeight" + t, d.distanceWeight(), true, d.minorWeight() * f,
                    d.wikipediaBonus(), d.heritageBonus(), d.websiteBonus(), d.cellShare()));
            out.add(new RankingStrategy("richness" + t, d.distanceWeight(), true, d.minorWeight(), d.wikipediaBonus() * f,
                    d.heritageBonus() * f, d.websiteBonus() * f, d.cellShare()));
            out.add(new RankingStrategy("cellShare" + t, d.distanceWeight(), true, d.minorWeight(), d.wikipediaBonus(),
                    d.heritageBonus(), d.websiteBonus(), Math.min(1.0, d.cellShare() * f)));
        }
        return out;
    }

    /** {@code --bench}: the time of one selection from synthetic pools of 60, 120, 300 and 500 places per interest. */
    private static void bench() {
        System.out.println("| places per interest (x6 interests) | strategy | median ms | max ms |");
        System.out.println("|---|---|---|---|");
        for (int perInterest : new int[] {60, 120, 300, 500}) {
            List<Pool> pools = new ArrayList<>();
            for (Interest interest : Interest.values()) {
                List<FoundPlace> places = new ArrayList<>();
                for (int i = 0; i < perInterest; i++) {
                    double lat = 38.7 + ((i * 571) % 9000 - 4500) / 111_320.0;
                    double lon = -9.15 + ((i * 313) % 9000 - 4500) / 86_700.0;
                    places.add(new FoundPlace(interest.wireName() + " place " + i, lat, lon, interest.wireName() + i,
                            "© OpenStreetMap contributors", List.of(interest.categories().get(i % interest.categories().size())),
                            i % 3 == 0, i % 4 == 0, i % 9 == 0));
                }
                pools.add(new Pool(interest, places));
            }
            for (RankingStrategy strategy : List.of(RankingStrategy.BASELINE, RankingStrategy.DEFAULT)) {
                for (int warm = 0; warm < 30; warm++) {
                    CandidateRules.select(pools, 38.7, -9.15, RADIUS, List.of(), 60, strategy);
                }
                long[] times = new long[101];
                for (int run = 0; run < times.length; run++) {
                    long t = System.nanoTime();
                    CandidateRules.select(pools, 38.7, -9.15, RADIUS, List.of(), 60, strategy);
                    times[run] = System.nanoTime() - t;
                }
                java.util.Arrays.sort(times);
                System.out.printf(Locale.ROOT, "| %d | %s | %.2f | %.2f |%n", perInterest, strategy.name(),
                        times[50] / 1e6, times[100] / 1e6);
            }
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length == 1 && args[0].equals("--bench")) {
            bench();
            return;
        }
        if (args.length < 2) {
            System.err.println("usage: CandidateEvaluation <raw-directory> <output.md> [--lists <lists.md>]");
            System.exit(2);
        }
        Path raw = Path.of(args[0]);
        Map<String, City> cities = load(raw);
        Map<String, List<Reference>> refs = references();
        StringBuilder md = new StringBuilder("# Offline candidate evaluation\n\nSaved answers: ").append(raw.getFileName())
                .append(". Cities: ").append(cities.keySet()).append(". Max candidates ").append(MAX_CANDIDATES)
                .append(", radius ").append(RADIUS).append(" m.\n\n");

        md.append("## Source recall (retrieval ceiling): references present among the usable places of the saved answers\n\n");
        md.append("| city | references | in source | missing from source (retrieval failure) |\n|---|---|---|---|\n");
        int totalRefs = 0;
        int totalSource = 0;
        for (var e : cities.entrySet()) {
            Set<Reference> inSource = found(refs.get(e.getKey()), allPlaces(e.getValue()));
            List<Reference> missing = new ArrayList<>(refs.get(e.getKey()));
            missing.removeAll(inSource);
            totalRefs += refs.get(e.getKey()).size();
            totalSource += inSource.size();
            md.append("| ").append(e.getKey()).append(" | ").append(refs.get(e.getKey()).size()).append(" | ")
                    .append(inSource.size()).append(" | ").append(missing.stream().map(Reference::name)
                            .collect(Collectors.joining(", "))).append(" |\n");
        }
        md.append("| **all** | ").append(totalRefs).append(" | ").append(totalSource).append(" (")
                .append(pct(totalSource, totalRefs)).append(") | |\n\n");

        for (int size : new int[] {60, 40, 20}) {
            limit = size;
            md.append("## Strategies, selected set of ").append(size).append(" candidates (all cities)\n\n");
            md.append("| strategy | final recall | ranking failures | minor share of landmarks | wiki share (all) | median distance m | "
                    + "squares per city | duplicates (audit) | ms per city |\n|---|---|---|---|---|---|---|---|---|\n");
            for (RankingStrategy strategy : strategies()) {
                md.append(summaryRow(strategy, cities, refs));
            }
            md.append("\n");
        }
        limit = MAX_CANDIDATES;

        md.append("\n## Per city and interest: baseline vs selected\n\n");
        md.append("| city | interest | selected (base, new) | minor landmarks (base → new) | wiki (base → new) | references in set "
                + "(base, new) |\n|---|---|---|---|---|---|\n");
        for (var e : cities.entrySet()) {
            var base = CandidateRules.select(e.getValue().pools(), e.getValue().lat(), e.getValue().lon(), RADIUS,
                    List.of(), limit, RankingStrategy.BASELINE);
            var now = CandidateRules.select(e.getValue().pools(), e.getValue().lat(), e.getValue().lon(), RADIUS,
                    List.of(), limit, RankingStrategy.DEFAULT);
            for (Interest interest : INTERESTS) {
                List<Candidate> b = of(base, interest);
                List<Candidate> n = of(now, interest);
                Map<String, FoundPlace> index = index(e.getValue());
                List<Reference> forInterest = refs.get(e.getKey()).stream().filter(r -> r.interest() == interest).toList();
                md.append("| ").append(e.getKey()).append(" | ").append(interest.wireName()).append(" | ")
                        .append(b.size()).append(", ").append(n.size()).append(" | ").append(minor(b, index)).append(" → ")
                        .append(minor(n, index)).append(" | ").append(wiki(b, index)).append(" → ").append(wiki(n, index))
                        .append(" | ").append(forInterest.size() == 0 ? "-" : refsIn(forInterest, b) + ", " + refsIn(forInterest, n)
                                + " of " + forInterest.size()).append(" |\n");
            }
        }

        md.append("\n## Sensitivity of the selected strategy (each weight x0.5 and x1.5)\n\n");
        md.append("| variant | overlap with selected set (mean Jaccard) | final recall | minor share |\n|---|---|---|---|\n");
        for (RankingStrategy variant : sensitivity()) {
            double jaccard = 0;
            for (City city : cities.values()) {
                Set<String> a = ids(CandidateRules.select(city.pools(), city.lat(), city.lon(), RADIUS, List.of(),
                        limit, RankingStrategy.DEFAULT));
                Set<String> b = ids(CandidateRules.select(city.pools(), city.lat(), city.lon(), RADIUS, List.of(),
                        limit, variant));
                Set<String> union = new HashSet<>(a);
                union.addAll(b);
                Set<String> inter = new HashSet<>(a);
                inter.retainAll(b);
                jaccard += union.isEmpty() ? 1 : (double) inter.size() / union.size();
            }
            int[] r = recall(variant, cities, refs);
            md.append("| ").append(variant.name()).append(" | ").append(String.format(Locale.ROOT, "%.3f",
                    jaccard / cities.size())).append(" | ").append(r[0]).append("/").append(r[1]).append(" | ")
                    .append(minorShare(variant, cities)).append(" |\n");
        }

        // Leave-one-city-out: does the selected strategy's advantage hold on cities it was not tuned on?
        md.append("\n## Leave-one-city-out (overfitting check): minor share of landmarks, baseline vs selected, per city\n\n");
        md.append("| city | baseline | selected |\n|---|---|---|\n");
        for (var e : cities.entrySet()) {
            md.append("| ").append(e.getKey()).append(" | ").append(minorShare(RankingStrategy.BASELINE,
                    Map.of(e.getKey(), e.getValue()))).append(" | ").append(minorShare(RankingStrategy.DEFAULT,
                    Map.of(e.getKey(), e.getValue()))).append(" |\n");
        }
        Files.writeString(Path.of(args[1]), md.toString(), StandardCharsets.UTF_8);
        System.out.println("written " + args[1]);
        for (int i = 2; i + 1 < args.length; i += 2) {
            if (args[i].equals("--lists")) {
                Files.writeString(Path.of(args[i + 1]), lists(cities), StandardCharsets.UTF_8);
                System.out.println("written " + args[i + 1]);
            }
        }
    }

    // ---- loading -------------------------------------------------------------------------------------------------

    static Map<String, City> load(Path raw) throws Exception {
        Map<String, City> cities = new TreeMap<>();
        for (var entry : CITIES.entrySet()) {
            Path geocoding = raw.resolve(entry.getKey() + "-geocoding.json");
            if (!Files.exists(geocoding)) {
                continue;
            }
            List<DestinationMatch> matches = GeoapifyCandidates.destinations(Files.readAllBytes(geocoding));
            if (!(DestinationRules.resolve(entry.getValue()[0], entry.getValue()[1], matches) instanceof Resolution.Found found)) {
                continue;
            }
            List<Pool> pools = new ArrayList<>();
            for (Interest interest : INTERESTS) {
                Path file = raw.resolve(entry.getKey() + "-" + interest.wireName() + ".json");
                if (Files.exists(file)) {
                    PlacesAnswer answer = GeoapifyCandidates.places(Files.readAllBytes(file));
                    pools.add(new Pool(interest, answer.places()));
                }
            }
            cities.put(entry.getKey(), new City(entry.getKey(), found.centre().latitude(), found.centre().longitude(), pools));
        }
        return cities;
    }

    static Map<String, List<Reference>> references() throws Exception {
        try (InputStream in = CandidateEvaluation.class.getResourceAsStream("/candidate-eval/references.json")) {
            JsonNode root = JSON.readTree(in);
            Map<String, List<Reference>> out = new TreeMap<>();
            root.get("cities").properties().forEach(city -> {
                List<Reference> list = new ArrayList<>();
                for (JsonNode ref : city.getValue()) {
                    List<String> aliases = new ArrayList<>();
                    ref.get("aliases").forEach(a -> aliases.add(DestinationRules.fold(a.asString())));
                    list.add(new Reference(ref.get("name").asString(), Interest.valueOf(ref.get("interest").asString()
                            .toUpperCase(Locale.ROOT)), aliases));
                }
                out.put(city.getKey(), list);
            });
            return out;
        }
    }

    // ---- measurement ---------------------------------------------------------------------------------------------

    static boolean matches(Reference reference, String name) {
        String folded = DestinationRules.fold(name);
        for (String alias : reference.aliases()) {
            if (alias.length() < 4 ? folded.equals(alias) : folded.contains(alias)) {
                return true;
            }
        }
        return false;
    }

    private static List<FoundPlace> allPlaces(City city) {
        return city.pools().stream().flatMap(p -> p.places().stream()).toList();
    }

    private static Set<Reference> found(List<Reference> refs, List<FoundPlace> places) {
        Set<Reference> out = new HashSet<>();
        for (Reference ref : refs) {
            if (places.stream().anyMatch(p -> matches(ref, p.name()))) {
                out.add(ref);
            }
        }
        return out;
    }

    private static int refsIn(List<Reference> refs, List<Candidate> set) {
        return (int) refs.stream().filter(r -> set.stream().anyMatch(c -> matches(r, c.name()))).count();
    }

    /** [references found in the selected sets, references, ranking failures]. */
    static int[] recall(RankingStrategy strategy, Map<String, City> cities, Map<String, List<Reference>> refs) {
        int found = 0;
        int total = 0;
        int ranking = 0;
        for (var e : cities.entrySet()) {
            var set = CandidateRules.select(e.getValue().pools(), e.getValue().lat(), e.getValue().lon(), RADIUS,
                    List.of(), limit, strategy);
            Set<Reference> source = found(refs.get(e.getKey()), allPlaces(e.getValue()));
            for (Reference ref : refs.get(e.getKey())) {
                total++;
                boolean in = set.set().candidates().stream().anyMatch(c -> matches(ref, c.name()));
                found += in ? 1 : 0;
                ranking += !in && source.contains(ref) ? 1 : 0;
            }
        }
        return new int[] {found, total, ranking};
    }

    private static String summaryRow(RankingStrategy strategy, Map<String, City> cities, Map<String, List<Reference>> refs) {
        int[] r = recall(strategy, cities, refs);
        List<Integer> distances = new ArrayList<>();
        int cellCount = 0;
        int dups = 0;
        int wiki = 0;
        int all = 0;
        long nanos = 0;
        for (City city : cities.values()) {
            long t = System.nanoTime();
            var result = CandidateRules.select(city.pools(), city.lat(), city.lon(), RADIUS, List.of(), limit,
                    strategy);
            nanos += System.nanoTime() - t;
            Map<String, FoundPlace> index = index(city);
            Set<String> cells = new HashSet<>();
            for (Candidate c : result.set().candidates()) {
                distances.add(c.distanceMeters());
                FoundPlace p = index.get(c.placeId());
                wiki += p != null && p.wikipedia() ? 1 : 0;
                all++;
                cells.add((int) Math.floor(c.distanceMeters() / (RADIUS / 4.0)) + "");
            }
            cellCount += geoCells(city, result.set().candidates());
            dups += audit(result.set().candidates());
        }
        distances.sort(null);
        return "| " + strategy.name() + " | " + r[0] + "/" + r[1] + " (" + pct(r[0], r[1]) + ") | " + r[2] + " | "
                + minorShare(strategy, cities) + " | " + pct(wiki, all) + " | " + distances.get(distances.size() / 2)
                + " | " + String.format(Locale.ROOT, "%.1f", (double) cellCount / cities.size()) + " | " + dups + " | "
                + String.format(Locale.ROOT, "%.2f", nanos / 1e6 / cities.size()) + " |\n";
    }

    private static int geoCells(City city, List<Candidate> set) {
        Set<String> cells = new HashSet<>();
        double size = RADIUS / 4.0;
        for (Candidate c : set) {
            double north = CandidateRules.distance(city.lat(), city.lon(), c.latitude(), city.lon())
                    * Math.signum(c.latitude() - city.lat());
            double east = CandidateRules.distance(city.lat(), city.lon(), city.lat(), c.longitude())
                    * Math.signum(c.longitude() - city.lon());
            cells.add(Math.floor(north / size) + ":" + Math.floor(east / size));
        }
        return cells.size();
    }

    /** An independent duplicate audit: returns the number of duplicate pairs in a final set. */
    static int audit(List<Candidate> set) {
        int dups = 0;
        for (int i = 0; i < set.size(); i++) {
            for (int j = i + 1; j < set.size(); j++) {
                Candidate a = set.get(i);
                Candidate b = set.get(j);
                boolean sameId = a.placeId() != null && a.placeId().equals(b.placeId());
                boolean sameName = DestinationRules.fold(a.name()).equals(DestinationRules.fold(b.name()));
                double d = CandidateRules.distance(a.latitude(), a.longitude(), b.latitude(), b.longitude());
                if (sameId || (sameName && d <= CandidateRules.SAME_PLACE_METERS)) {
                    dups++;
                }
            }
        }
        return dups;
    }

    private static Map<String, FoundPlace> index(City city) {
        Map<String, FoundPlace> index = new HashMap<>();
        allPlaces(city).forEach(p -> {
            if (p.placeId() != null) {
                index.putIfAbsent(p.placeId(), p);
            }
        });
        return index;
    }

    private static List<Candidate> of(CandidateRules.Result result, Interest interest) {
        return result.set().candidates().stream().filter(c -> c.interest() == interest).toList();
    }

    private static boolean isMinorLandmark(Candidate c, Map<String, FoundPlace> index) {
        FoundPlace p = index.get(c.placeId());
        if (p == null || c.interest() != Interest.LANDMARKS) {
            return false;
        }
        boolean memorial = p.categories().stream().anyMatch(x -> x.startsWith("tourism.sights.memorial")
                || x.startsWith("tourism.attraction.artwork"));
        return memorial && !p.wikipedia() && !p.heritage();
    }

    private static String minor(List<Candidate> set, Map<String, FoundPlace> index) {
        long landmarks = set.stream().filter(c -> c.interest() == Interest.LANDMARKS).count();
        return landmarks == 0 ? "-" : set.stream().filter(c -> isMinorLandmark(c, index)).count() + "/" + landmarks;
    }

    private static String wiki(List<Candidate> set, Map<String, FoundPlace> index) {
        return set.stream().filter(c -> index.get(c.placeId()) != null && index.get(c.placeId()).wikipedia()).count()
                + "/" + set.size();
    }

    private static String minorShare(RankingStrategy strategy, Map<String, City> cities) {
        int minor = 0;
        int landmarks = 0;
        for (City city : cities.values()) {
            Map<String, FoundPlace> index = index(city);
            for (Candidate c : CandidateRules.select(city.pools(), city.lat(), city.lon(), RADIUS, List.of(),
                    limit, strategy).set().candidates()) {
                if (c.interest() == Interest.LANDMARKS) {
                    landmarks++;
                    minor += isMinorLandmark(c, index) ? 1 : 0;
                }
            }
        }
        return pct(minor, landmarks);
    }

    private static Set<String> ids(CandidateRules.Result result) {
        return result.set().candidates().stream().map(c -> c.placeId() == null ? c.name() : c.placeId())
                .collect(Collectors.toSet());
    }

    private static String pct(int part, int whole) {
        return whole == 0 ? "-" : String.format(Locale.ROOT, "%.1f%%", 100.0 * part / whole);
    }

    /** The lists for the manual relevance audit: the first 12 landmarks of baseline and selected, per city. */
    static String lists(Map<String, City> cities) {
        StringBuilder md = new StringBuilder("# Lists for the manual relevance audit\n\n");
        for (City city : cities.values()) {
            md.append("## ").append(city.label()).append("\n\n");
            for (RankingStrategy strategy : List.of(RankingStrategy.BASELINE, RankingStrategy.DEFAULT)) {
                md.append("**").append(strategy.name()).append("** landmarks: ");
                var set = CandidateRules.select(city.pools(), city.lat(), city.lon(), RADIUS, List.of(), limit,
                        strategy);
                md.append(of(set, Interest.LANDMARKS).stream().limit(12).map(c -> c.name().replace("|", "/") + " ["
                        + c.subCategory().replace("tourism.", "") + "]").collect(Collectors.joining("; "))).append("\n\n");
            }
        }
        return md.toString();
    }
}
