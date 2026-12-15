package com.tripsync.snapshot;

import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.planning.Candidate;
import com.tripsync.planning.CandidateRules;
import com.tripsync.planning.CandidateRules.Pool;
import com.tripsync.planning.CandidateRulesAccess;
import com.tripsync.planning.DestinationRules;
import com.tripsync.planning.Interest;
import com.tripsync.planning.RankingStrategy;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The final, bounded acceptance procedure of the Wikidata snapshot (Phase 12.3C.1G), as an offline tool over saved public
 * answers. It makes NO request and reads no credential.
 *
 * <ol>
 *   <li>{@code plan}: writes the exact commands of the live run (one snapshot request per destination, dry run, 6 s apart)
 *       and the SHA-256 of every query, to be saved BEFORE the first request. Requests: 10 held-out + 4 regression.</li>
 *   <li>The operator runs the commands (the snapshot command with {@code --dry-run --save-raw}).</li>
 *   <li>{@code evaluate}: parses each saved answer with the PRODUCTION parser, rules and ranking, measures every gate
 *       on the held-out destinations only, reports the regression destinations separately, and writes an anonymised,
 *       randomised relevance sheet.</li>
 *   <li>{@code score-relevance}: the human relevance share of the labelled sheet.</li>
 * </ol>
 *
 * <p>What it measures and what it does not: the final candidates here are the SNAPSHOT's landmarks and museums run through
 * the production selection (the Geoapify places of the destination are not requested: no credit is spent). Geoapify places
 * can only add to the SOURCE, so source recall is a lower bound; the final set is capped and Geoapify places compete for
 * its slots, so final-set recall measures the snapshot alone, not the hybrid. The gates are the original ones and are not
 * lowered.
 */
public final class HybridAcceptance {

    static final double LANDMARK_RECALL_GATE = 0.60;
    static final double MUSEUM_RECALL_GATE = 0.60;
    static final double RELEVANCE_GATE = 0.80;
    static final int USABLE_OF = 20;
    static final int USABLE_GATE = 15;
    static final int RADIUS = 8000;
    static final int MAX_CANDIDATES = 60;
    static final String ATTRIBUTION = "Wikidata (CC0 1.0)";
    private static final Pattern QID = Pattern.compile("Q[1-9][0-9]{0,15}");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    record Destination(String key, String city, String country, double latitude, double longitude, List<String> languages) {

        List<String> askedLanguages() {
            List<String> all = new ArrayList<>(languages);
            if (!all.contains("en")) {
                all.add("en");
            }
            return all;
        }

        String file() {
            return SnapshotRefresh.rawFileName(DestinationRules.key(city, country).orElseThrow());
        }
    }

    record Reference(String name, Interest interest, List<String> aliases) {

        boolean matches(String label) {
            String folded = DestinationRules.fold(label);
            return aliases.stream().anyMatch(a -> a.length() < 4 ? folded.equals(a) : folded.contains(a));
        }
    }

    record Plan(List<Destination> heldOut, List<Destination> regression, Map<String, List<Reference>> references) {
    }

    private HybridAcceptance() {
    }

    // ---- inputs --------------------------------------------------------------------------------------------------

    static Plan load(Path heldout, Path frozen) throws IOException {
        JsonNode h = JSON.readTree(Files.readString(heldout, StandardCharsets.UTF_8));
        JsonNode f = JSON.readTree(Files.readString(frozen, StandardCharsets.UTF_8));
        Map<String, List<Reference>> refs = new TreeMap<>();
        for (JsonNode source : List.of(h, f)) {
            source.path("cities").properties().forEach(city -> {
                List<Reference> list = new ArrayList<>();
                for (JsonNode ref : city.getValue()) {
                    List<String> aliases = new ArrayList<>();
                    ref.path("aliases").forEach(a -> aliases.add(DestinationRules.fold(a.asString())));
                    list.add(new Reference(ref.path("name").asString(), Interest.valueOf(ref.path("interest").asString()
                            .toUpperCase(Locale.ROOT)), aliases));
                }
                refs.putIfAbsent(city.getKey(), list);
            });
        }
        List<Destination> held = new ArrayList<>();
        Set<String> unseen = new LinkedHashSet<>();
        h.path("cities").propertyNames().forEach(unseen::add);
        h.path("frozenUnseen").forEach(c -> unseen.add(c.asString()));
        for (String key : unseen) {
            held.add(destination(key, h.path("destinations").path(key)));
        }
        List<Destination> regression = new ArrayList<>();
        h.path("regression").properties().forEach(e -> regression.add(destination(e.getKey(), e.getValue())));
        return new Plan(held, regression, refs);
    }

    private static Destination destination(String key, JsonNode d) {
        if (d.isMissingNode()) {
            throw new IllegalArgumentException("No destination for " + key);
        }
        List<String> languages = new ArrayList<>();
        d.path("languages").forEach(l -> languages.add(l.asString()));
        return new Destination(key, d.path("city").asString(), d.path("country").asString(), d.path("latitude").asDouble(),
                d.path("longitude").asDouble(), languages);
    }

    // ---- plan ----------------------------------------------------------------------------------------------------

    static String commands(Plan plan, String jar, String rawDir) {
        StringBuilder out = new StringBuilder("#!/usr/bin/env bash\n"
                + "# Phase 12.3C.1H acceptance: ONE Wikidata request per destination, dry run (nothing is written to any\n"
                + "# database), 6 seconds apart, no retry. Needs WIKIDATA_USER_AGENT in the environment (never in this file)\n"
                + "# and the packaged jar.\nset -u\n: \"${WIKIDATA_USER_AGENT:?set WIKIDATA_USER_AGENT}\"\n");
        List<Destination> all = new ArrayList<>(plan.heldOut());
        all.addAll(plan.regression());
        for (Destination d : all) {
            out.append("java -Dloader.main=com.tripsync.snapshot.SnapshotCli -cp ").append(shellQuote(jar))
                    .append(" org.springframework.boot.loader.launch.PropertiesLauncher refresh --dry-run --force --city '")
                    .append(d.city().replace("'", "'\\''")).append("' --country ").append(d.country()).append(" --lat ")
                    .append(d.latitude()).append(" --lon ").append(d.longitude()).append(" --languages ")
                    .append(String.join(",", d.languages())).append(" --save-raw ").append(shellQuote(rawDir))
                    .append(" || { echo 'stopped at ").append(d.key()).append("'; exit 1; }\nsleep 6\n");
        }
        return out.toString();
    }

    private static String shellQuote(String text) {
        return "'" + text.replace("'", "'\\''") + "'";
    }

    /** One line per destination: the SHA-256 of its exact query (to be saved before the run) and the request count. */
    static String queryHashes(Plan plan) throws Exception {
        StringBuilder out = new StringBuilder();
        List<Destination> all = new ArrayList<>(plan.heldOut());
        all.addAll(plan.regression());
        for (Destination d : all) {
            String query = WikidataClassPolicy.query(d.latitude(), d.longitude(), SnapshotRefresh.DEFAULT_RADIUS_METERS,
                    d.askedLanguages(), SnapshotRefresh.QUERY_LIMIT);
            out.append(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(query.getBytes(
                    StandardCharsets.UTF_8)))).append("  ").append(d.key()).append('\n');
        }
        return out.append("requests=").append(all.size()).append(" policy=").append(WikidataClassPolicy.VERSION)
                .append(" query=").append(WikidataClassPolicy.QUERY_VERSION).append('\n').toString();
    }

    // ---- evaluation ----------------------------------------------------------------------------------------------

    /** What one destination's saved answer produced. */
    record Result(Destination destination, boolean present, String refusal, int rows, int parsed, int rejected,
            List<Candidate> finalSet, Map<Interest, int[]> recall, Map<Interest, int[]> sourceRecall, List<String> missed,
            int duplicates, int invalid, int invented, int usable) {

        static Result empty(Destination d, boolean present, String refusal, int rows, int parsed, int rejected) {
            return new Result(d, present, refusal, rows, parsed, rejected, List.of(), Map.of(), Map.of(), List.of(), 0, 0, 0, 0);
        }
    }

    static Result evaluate(Destination d, Path raw, List<Reference> references) throws IOException {
        Path file = raw.resolve(d.file());
        if (!Files.exists(file)) {
            return Result.empty(d, false, "NOT RUN", 0, 0, 0);
        }
        byte[] bytes = Files.readAllBytes(file);
        WikidataSnapshotParser.Parsed parsed;
        try {
            parsed = WikidataSnapshotParser.parse(bytes, d.askedLanguages());
        } catch (SnapshotException e) {
            return Result.empty(d, true, e.category(), 0, 0, 0);
        }
        SnapshotRules.Verdict verdict = SnapshotRules.check(parsed, 0, SnapshotRefresh.QUERY_LIMIT, d.latitude(),
                d.longitude(), RADIUS);
        if (!verdict.accepted()) {
            return Result.empty(d, true, "REJECTED:" + String.join(",", verdict.reasons()), parsed.rows(),
                    parsed.places().size(), parsed.rejectedTotal());
        }
        List<String> chain = JdbcLandmarkSnapshots.chain(List.of(), d.askedLanguages());
        List<FoundPlace> places = new ArrayList<>();
        for (SnapshotPlace place : parsed.places()) {
            FoundPlace found = JdbcLandmarkSnapshots.convert(place, chain);
            if (found != null) {
                places.add(found);
            }
        }
        List<FoundPlace> landmarks = places.stream().filter(p -> !p.categories().contains("entertainment.museum")).toList();
        List<FoundPlace> museums = places.stream().filter(p -> p.categories().contains("entertainment.museum")).toList();
        List<Candidate> set = CandidateRules.select(List.of(new Pool(Interest.LANDMARKS, landmarks),
                new Pool(Interest.MUSEUMS, museums)), d.latitude(), d.longitude(), RADIUS, List.of(), MAX_CANDIDATES,
                RankingStrategy.DEFAULT, d.city()).set().candidates();

        Map<Interest, int[]> recall = new LinkedHashMap<>();
        Map<Interest, int[]> source = new LinkedHashMap<>();
        List<String> missed = new ArrayList<>();
        for (Interest interest : List.of(Interest.LANDMARKS, Interest.MUSEUMS)) {
            int[] r = new int[2];
            int[] s = new int[2];
            for (Reference ref : references) {
                if (ref.interest() != interest) {
                    continue;
                }
                r[1]++;
                s[1]++;
                boolean inSource = places.stream().anyMatch(p -> labelsOf(p.name(), p.labels()).stream().anyMatch(ref::matches));
                boolean inFinal = set.stream().anyMatch(c -> labelsOf(c.name(), c.labels()).stream().anyMatch(ref::matches));
                s[0] += inSource ? 1 : 0;
                r[0] += inFinal ? 1 : 0;
                if (!inFinal) {
                    missed.add(ref.name() + (inSource ? " (in the snapshot, not in the final set)" : " (not in the snapshot)"));
                }
            }
            recall.put(interest, r);
            source.put(interest, s);
        }
        Set<String> sourceQids = new java.util.HashSet<>();
        parsed.places().forEach(p -> sourceQids.add(p.qid()));
        int usable = (int) set.stream().filter(c -> c.interest() == Interest.LANDMARKS).limit(USABLE_OF)
                .filter(c -> CandidateRulesAccess.acceptableName(c.name())).count();
        return new Result(d, true, null, parsed.rows(), parsed.places().size(), parsed.rejectedTotal(), set, recall, source,
                missed, duplicates(set), invalid(set), invented(set, sourceQids, bytes), usable);
    }

    private static List<String> labelsOf(String name, Map<String, String> labels) {
        List<String> all = new ArrayList<>();
        all.add(name);
        all.addAll(labels.values());
        return all;
    }

    /** Pairs of final candidates that are the same place: the same QID, or the same folded name within 150 m. */
    static int duplicates(List<Candidate> set) {
        int count = 0;
        for (int i = 0; i < set.size(); i++) {
            for (int j = i + 1; j < set.size(); j++) {
                Candidate a = set.get(i);
                Candidate b = set.get(j);
                boolean sameQid = a.wikidataId() != null && a.wikidataId().equals(b.wikidataId());
                boolean sameName = DestinationRules.fold(a.name()).equals(DestinationRules.fold(b.name()))
                        && CandidateRulesAccess.distance(a.latitude(), a.longitude(), b.latitude(), b.longitude()) <= 150;
                if (sameQid || sameName) {
                    count++;
                }
            }
        }
        return count;
    }

    /** Candidates without valid coordinates or provenance (source, QID, credit). */
    static int invalid(List<Candidate> set) {
        return (int) set.stream().filter(c -> !(Math.abs(c.latitude()) <= 90 && Math.abs(c.longitude()) <= 180
                && c.source() == com.tripsync.itinerary.PlaceSource.WIKIDATA && c.placeId() != null
                && QID.matcher(c.placeId()).matches() && c.placeId().equals(c.wikidataId())
                && ATTRIBUTION.equals(c.attribution()) && !c.labels().isEmpty())).count();
    }

    /** Candidates whose QID is not in the saved answer: an invented place. */
    static int invented(List<Candidate> set, Set<String> sourceQids, byte[] raw) {
        String text = new String(raw, StandardCharsets.UTF_8);
        return (int) set.stream().filter(c -> !sourceQids.contains(c.wikidataId())
                || !text.contains("http://www.wikidata.org/entity/" + c.wikidataId() + "\"")).count();
    }

    // ---- report --------------------------------------------------------------------------------------------------

    static String report(Plan plan, Path raw) throws IOException {
        StringBuilder out = new StringBuilder("# Hybrid snapshot acceptance (Phase 12.3C.1H)\n\n");
        out.append("Policy ").append(WikidataClassPolicy.VERSION).append(", query ").append(WikidataClassPolicy.QUERY_VERSION)
                .append(", ranking ").append(RankingStrategy.DEFAULT.name())
                .append(". Final candidates = the snapshot's places through the production selection (Geoapify places are not "
                        + "requested here).\n\n");
        List<Result> held = new ArrayList<>();
        for (Destination d : plan.heldOut()) {
            held.add(evaluate(d, raw, plan.references().getOrDefault(d.key(), List.of())));
        }
        out.append("## Held-out destinations (the gates)\n\n").append(table(held));
        int[] landmarks = pooled(held, Interest.LANDMARKS, false);
        int[] museums = pooled(held, Interest.MUSEUMS, false);
        int[] sourceLandmarks = pooled(held, Interest.LANDMARKS, true);
        int[] sourceMuseums = pooled(held, Interest.MUSEUMS, true);
        int notRun = (int) held.stream().filter(r -> !r.present()).count();
        int refused = (int) held.stream().filter(r -> r.present() && r.refusal() != null).count();
        int incomplete = notRun + refused;
        int duplicates = held.stream().mapToInt(Result::duplicates).sum();
        int invalid = held.stream().mapToInt(Result::invalid).sum();
        int invented = held.stream().mapToInt(Result::invented).sum();
        long weak = held.stream().filter(r -> r.present() && r.refusal() == null && r.usable() < USABLE_GATE).count();
        out.append("\n| gate | result | verdict |\n|---|---|---|\n");
        out.append(gate("Landmark recall, final set (>= 60%)", landmarks, LANDMARK_RECALL_GATE, incomplete));
        out.append(gate("Landmark recall, source (>= 60%)", sourceLandmarks, LANDMARK_RECALL_GATE, incomplete));
        out.append(gate("Museum recall, final set (>= 60%)", museums, MUSEUM_RECALL_GATE, incomplete));
        out.append(gate("Museum recall, source (>= 60%)", sourceMuseums, MUSEUM_RECALL_GATE, incomplete));
        out.append("| Usable landmarks (>= ").append(USABLE_GATE).append(" of ").append(USABLE_OF)
                .append(" in every destination) | ").append(weak).append(" destinations below | ")
                .append(verdict(incomplete, weak == 0)).append(" |\n");
        out.append("| Duplicate final candidates (0) | ").append(duplicates).append(" | ")
                .append(verdict(incomplete, duplicates == 0)).append(" |\n");
        out.append("| Valid coordinates and provenance (all) | ").append(invalid).append(" invalid | ")
                .append(verdict(incomplete, invalid == 0)).append(" |\n");
        out.append("| Invented places (0) | ").append(invented).append(" | ").append(verdict(incomplete, invented == 0))
                .append(" |\n");
        out.append("| Blind human relevance (>= 80%) | PENDING: label the sheet and run score-relevance | PENDING |\n");
        out.append("| Minor share (<= 20%) | not measurable from classes alone: covered by the human relevance label | - |\n");
        out.append("\nThe duplicate, provenance, invented-place and usable-landmark rows are CONSISTENCY CHECKS: they apply the "
                + "same rules the selection and the converter apply, so they are not an independent audit. Judge duplicates "
                + "and usability by hand too. Final-set recall is of the snapshot alone and is NOT a lower bound for the "
                + "hybrid, whose Geoapify places compete for the same slots; only source recall is.\n");
        out.append("\nA gate is never passed with a destination that was not run or whose answer was refused (INCOMPLETE).\n");
        out.append("\n## Misses (held-out)\n\n");
        held.forEach(r -> r.missed().forEach(m -> out.append("- ").append(r.destination().key()).append(": ").append(m)
                .append('\n')));
        List<Result> regression = new ArrayList<>();
        for (Destination d : plan.regression()) {
            regression.add(evaluate(d, raw, plan.references().getOrDefault(d.key(), List.of())));
        }
        out.append("\n## Regression destinations (examined in Phase 12.3C.1F: NOT held out, NOT counted in any gate)\n\n")
                .append(table(regression));
        return out.toString();
    }

    private static String verdict(int incomplete, boolean pass) {
        return incomplete > 0 ? "INCOMPLETE" : pass ? "PASS" : "FAIL";
    }

    private static String gate(String name, int[] part, double threshold, int incomplete) {
        double share = part[1] == 0 ? 0 : (double) part[0] / part[1];
        return "| " + name + " | " + part[0] + "/" + part[1] + " = " + String.format(Locale.ROOT, "%.1f%%", share * 100)
                + " | " + verdict(incomplete, share >= threshold && part[1] > 0) + " |\n";
    }

    private static int[] pooled(List<Result> results, Interest interest, boolean source) {
        int[] total = new int[2];
        for (Result r : results) {
            int[] part = (source ? r.sourceRecall() : r.recall()).get(interest);
            if (part != null) {
                total[0] += part[0];
                total[1] += part[1];
            }
        }
        return total;
    }

    private static String table(List<Result> results) {
        StringBuilder out = new StringBuilder("| destination | status | rows | places | rejected | landmarks final | museums final | "
                + "landmarks source | museums source | usable | dup | invalid | invented |\n"
                + "|---|---|---|---|---|---|---|---|---|---|---|---|---|\n");
        for (Result r : results) {
            out.append("| ").append(r.destination().key()).append(" | ").append(!r.present() ? "NOT RUN"
                    : r.refusal() != null ? r.refusal() : "ok").append(" | ").append(r.rows()).append(" | ")
                    .append(r.parsed()).append(" | ").append(r.rejected()).append(" | ")
                    .append(cell(r.recall().get(Interest.LANDMARKS))).append(" | ")
                    .append(cell(r.recall().get(Interest.MUSEUMS))).append(" | ")
                    .append(cell(r.sourceRecall().get(Interest.LANDMARKS))).append(" | ")
                    .append(cell(r.sourceRecall().get(Interest.MUSEUMS))).append(" | ").append(r.usable()).append(" | ")
                    .append(r.duplicates()).append(" | ").append(r.invalid()).append(" | ").append(r.invented())
                    .append(" |\n");
        }
        return out.toString();
    }

    private static String cell(int[] part) {
        return part == null ? "-" : part[0] + "/" + part[1];
    }

    // ---- blind relevance -----------------------------------------------------------------------------------------

    static final String RUBRIC = """
            # Relevance rubric (label each row Y or N in the last column)

            Judge each place by its name, the city and your own knowledge (look it up if needed). You are not told where the
            place came from, in which order it was offered, or whether it was offered more than once.

            Y (relevant): a visitor planning sightseeing in this city could plausibly add it as a stop: a notable building,
            temple, shrine, mosque, church, palace, castle, square, gate, tower, bridge, garden, viewpoint, archaeological
            site, museum or monument of real significance.

            N (not relevant): a plaque or minor memorial, a small statue of no particular fame, an office, a hotel, a
            utility, a station, an administrative area, a district or an ancient settlement that is not itself visitable,
            a duplicate of another row, or a place you cannot identify as visitable.

            Leave no row blank. Use N when unsure, and do not change a label after seeing the key.
            """;

    /** The anonymised, randomised sheet: the first 12 landmarks and 6 museums of each held-out final set. */
    static void writeSheet(Plan plan, Path raw, Path dir, long seed) throws IOException {
        record Item(String city, String name, String qid) {
        }
        List<Item> items = new ArrayList<>();
        for (Destination d : plan.heldOut()) {
            Result r = evaluate(d, raw, plan.references().getOrDefault(d.key(), List.of()));
            if (r.refusal() != null) {
                continue;
            }
            for (Interest interest : List.of(Interest.LANDMARKS, Interest.MUSEUMS)) {
                r.finalSet().stream().filter(c -> c.interest() == interest).limit(interest == Interest.LANDMARKS ? 12 : 6)
                        .forEach(c -> items.add(new Item(d.key(), c.name(), c.wikidataId())));
            }
        }
        items.sort(java.util.Comparator.comparing(Item::city).thenComparing(Item::qid));
        Collections.shuffle(items, new Random(seed));
        StringBuilder csv = new StringBuilder("id,city,name,label\n");
        StringBuilder key = new StringBuilder("{\"seed\":" + seed + ",\"items\":{");
        int n = 0;
        for (Item item : items) {
            String id = String.format(Locale.ROOT, "R%04d", ++n);
            csv.append(id).append(',').append(item.city()).append(',').append(quote(item.name())).append(",\n");
            key.append(n == 1 ? "" : ",").append('"').append(id).append("\":\"").append(item.qid()).append('"');
        }
        key.append("}}");
        Files.createDirectories(dir);
        Files.writeString(dir.resolve("relevance-sheet.csv"), csv, StandardCharsets.UTF_8);
        Files.writeString(dir.resolve("relevance-key.json"), key, StandardCharsets.UTF_8);
        Files.writeString(dir.resolve("relevance-rubric.md"), RUBRIC, StandardCharsets.UTF_8);
    }

    /** Relevance per city from the labelled sheet's lines: city to {yes, total}. A blank or other label is an error. */
    static Map<String, int[]> scoreRelevance(List<String> lines) {
        Map<String, int[]> perCity = new TreeMap<>();
        for (String line : lines.subList(1, lines.size())) {
            if (line.isBlank()) {
                continue;
            }
            String[] head = line.split(",", 3);
            String label = line.substring(line.lastIndexOf(',') + 1).strip().toUpperCase(Locale.ROOT);
            if (head.length < 3 || !(label.equals("Y") || label.equals("N"))) {
                throw new IllegalArgumentException("Every row needs a Y or N label");
            }
            int[] part = perCity.computeIfAbsent(head[1], k -> new int[2]);
            part[1]++;
            part[0] += label.equals("Y") ? 1 : 0;
        }
        return perCity;
    }

    /** The labelled rows must be exactly the sheet's rows (the key's identifiers, once each) and cover every city. */
    static void checkComplete(List<String> lines, String keyJson, Set<String> cities) {
        Set<String> expected = new java.util.HashSet<>(JSON.readTree(keyJson).path("items").propertyNames());
        Set<String> seen = new java.util.HashSet<>();
        Set<String> seenCities = new java.util.HashSet<>();
        for (String line : lines.subList(1, lines.size())) {
            if (line.isBlank()) {
                continue;
            }
            String[] head = line.split(",", 3);
            if (head.length < 3 || !seen.add(head[0])) {
                throw new IllegalStateException("INCOMPLETE: a row is malformed or repeated");
            }
            seenCities.add(head[1]);
        }
        if (!seen.equals(expected)) {
            throw new IllegalStateException("INCOMPLETE: the rows are not exactly those of the sheet");
        }
        if (!seenCities.equals(cities)) {
            throw new IllegalStateException("INCOMPLETE: not every held-out destination is in the sheet");
        }
    }

    /**
     * A quoted CSV field of untrusted text. A spreadsheet runs a field that starts like a formula, quoted or not, so such a
     * name is prefixed with an apostrophe.
     */
    static String quote(String text) {
        String safe = text.replace("\r", " ").replace("\n", " ");
        if (!safe.isEmpty() && "=+-@\t\uFF1D\uFF0B\uFF0D\uFF20".indexOf(safe.stripLeading().isEmpty() ? ' '
                : safe.stripLeading().charAt(0)) >= 0) {
            safe = "'" + safe;
        }
        return "\"" + safe.replace("\"", "\"\"") + "\"";
    }

    // ---- command line --------------------------------------------------------------------------------------------

    public static void main(String[] args) throws Exception {
        if (args.length < 1) {
            System.err.println("usage: plan --out DIR --jar JAR --raw DIR | evaluate --raw DIR --out FILE [--sheet-dir DIR "
                    + "--seed N] | score-relevance --labelled FILE --key relevance-key.json");
            System.exit(2);
        }
        Map<String, String> o = new TreeMap<>();
        for (int i = 1; i + 1 < args.length; i += 2) {
            o.put(args[i].substring(2), args[i + 1]);
        }
        Path resources = Path.of("src/test/resources/candidate-eval");
        Plan plan = load(resources.resolve("heldout-references.json"), resources.resolve("references.json"));
        switch (args[0]) {
            case "plan" -> {
                Path out = Path.of(o.get("out"));
                Files.createDirectories(out);
                Files.writeString(out.resolve("acceptance-commands.sh"), commands(plan, o.get("jar"), o.get("raw")));
                Files.writeString(out.resolve("query-hashes.txt"), queryHashes(plan));
                System.out.println("written " + out);
            }
            case "evaluate" -> {
                Files.writeString(Path.of(o.get("out")), report(plan, Path.of(o.get("raw"))), StandardCharsets.UTF_8);
                if (o.containsKey("sheet-dir")) {
                    writeSheet(plan, Path.of(o.get("raw")), Path.of(o.get("sheet-dir")),
                            Long.parseLong(o.getOrDefault("seed", "1237")));
                }
                System.out.println("written " + o.get("out"));
            }
            case "score-relevance" -> {
                List<String> labelled = Files.readAllLines(Path.of(o.get("labelled")), StandardCharsets.UTF_8);
                checkComplete(labelled, Files.readString(Path.of(o.get("key")), StandardCharsets.UTF_8),
                        plan.heldOut().stream().map(Destination::key).collect(java.util.stream.Collectors.toSet()));
                Map<String, int[]> perCity = scoreRelevance(labelled);
                int yes = 0;
                int total = 0;
                for (var e : perCity.entrySet()) {
                    yes += e.getValue()[0];
                    total += e.getValue()[1];
                    System.out.println(e.getKey() + ": " + e.getValue()[0] + "/" + e.getValue()[1]);
                }
                double share = total == 0 ? 0 : (double) yes / total;
                System.out.printf(Locale.ROOT, "relevance %d/%d = %.1f%% (gate >= 80%%): %s%n", yes, total, share * 100,
                        share >= RELEVANCE_GATE ? "PASS" : "FAIL");
            }
            default -> throw new IllegalArgumentException("Unknown command");
        }
    }
}
