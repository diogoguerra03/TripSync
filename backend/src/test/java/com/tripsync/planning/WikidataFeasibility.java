package com.tripsync.planning;

import com.tripsync.places.experiment.ExperimentPlan;
import com.tripsync.places.experiment.ExperimentRunner;
import com.tripsync.places.experiment.ExperimentRunner.Centre;
import com.tripsync.planning.CandidateEvaluation.Reference;
import com.tripsync.planning.CandidateRules.Pool;
import com.tripsync.planning.RetrievalExperimentEvaluation.Arm;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Offline evaluation of the Phase 12.3C.1F Wikidata feasibility answers (test tree, no network). It reuses the frozen
 * reference lists, the folded-alias matcher, the control arms of the saved Geoapify answers and the anonymised sheet
 * conventions of {@link RetrievalExperimentEvaluation}. Structured Wikidata data (CC0) and Wikipedia geosearch results
 * (a different source, not CC0) are evaluated as SEPARATE arms and never mixed. The selection rule was frozen before the
 * first request: landmarks = non-museum items by sitelink count descending (ties by QID), top {@value #LANDMARKS};
 * museums = museum items by the same order, top {@value #MUSEUMS}.
 */
final class WikidataFeasibility {

    static final int LANDMARKS = 20;
    static final int MUSEUMS = 10;
    static final int WIKIPEDIA_FIRST = 20;
    private static final double RADIUS = ExperimentPlan.RADIUS_METERS;
    private static final double TOLERANCE = 100;
    private static final Pattern QID = Pattern.compile("^http://www\\.wikidata\\.org/entity/(Q[1-9][0-9]*)$");
    private static final Pattern POINT = Pattern.compile("^Point\\((-?[0-9.]+(?:[eE][-+]?[0-9]+)?) (-?[0-9.]+(?:[eE][-+]?[0-9]+)?)\\)$",
            Pattern.CASE_INSENSITIVE);
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** One snapshot row. {@code sitelinks} is null when absent. Labels are null when the item has none in that language. */
    record Row(String qid, double lat, double lon, Integer sitelinks, boolean museum, boolean heritage, boolean unesco,
            String en, String local, String pt) {

        String name() {
            return en != null ? en : local != null ? local : pt != null ? pt : qid;
        }

        List<String> labels() {
            List<String> labels = new ArrayList<>();
            for (String l : new String[] {en, local, pt}) {
                if (l != null && !labels.contains(l)) {
                    labels.add(l);
                }
            }
            return labels;
        }

        boolean hasRealLabel() {
            return en != null || local != null || pt != null;
        }
    }

    record Wikipedia(String title, double lat, double lon, String type) {
    }

    private WikidataFeasibility() {
    }

    // ---- parsing -------------------------------------------------------------------------------------------------

    static List<Row> rows(byte[] answer) {
        List<Row> rows = new ArrayList<>();
        for (JsonNode b : JSON.readTree(answer).path("results").path("bindings")) {
            Matcher qid = QID.matcher(b.path("item").path("value").asString(""));
            Matcher point = POINT.matcher(b.path("loc").path("value").asString(""));
            if (!qid.matches() || !point.matches()) {
                throw new IllegalArgumentException("Invalid row (QID or coordinates)");
            }
            rows.add(new Row(qid.group(1), Double.parseDouble(point.group(2)), Double.parseDouble(point.group(1)),
                    b.has("sitelinks") ? Integer.valueOf(b.path("sitelinks").path("value").asString()) : null,
                    flag(b, "museum"), flag(b, "heritage"), flag(b, "unesco"), label(b, "labelEn"), label(b, "labelLocal"),
                    label(b, "labelPt")));
        }
        return rows;
    }

    private static boolean flag(JsonNode b, String name) {
        String v = b.path(name).path("value").asString("");
        return v.equals("true") || v.equals("1");
    }

    private static String label(JsonNode b, String name) {
        String v = b.path(name).path("value").asString(null);
        return v == null || v.isBlank() ? null : v;
    }

    static List<Wikipedia> wikipedia(byte[] answer) {
        List<Wikipedia> out = new ArrayList<>();
        for (JsonNode g : JSON.readTree(answer).path("query").path("geosearch")) {
            out.add(new Wikipedia(g.path("title").asString(""), g.path("lat").asDouble(), g.path("lon").asDouble(),
                    g.path("type").asString(null)));
        }
        return out;
    }

    // ---- the frozen selection rule -------------------------------------------------------------------------------

    static long number(String qid) {
        return Long.parseLong(qid.substring(1));
    }

    static List<Row> select(List<Row> rows, boolean museums, int size) {
        return rows.stream().filter(r -> r.museum() == museums && r.hasRealLabel())
                .sorted(Comparator.comparing((Row r) -> r.sitelinks() == null ? -1 : r.sitelinks()).reversed()
                        .thenComparing(r -> number(r.qid())))
                .limit(size).toList();
    }

    static double meters(Centre c, double lat, double lon) {
        return CandidateRules.distance(c.latitude(), c.longitude(), lat, lon);
    }

    // ---- measurement ---------------------------------------------------------------------------------------------

    /** For each reference of the class: the names (of any label) of the candidates that match it by the folded alias. */
    static Map<Reference, List<String>> matches(List<Reference> refs, List<List<String>> candidates) {
        Map<Reference, List<String>> out = new LinkedHashMap<>();
        for (Reference ref : refs) {
            List<String> hit = new ArrayList<>();
            for (List<String> names : candidates) {
                for (String name : names) {
                    if (CandidateEvaluation.matches(ref, name)) {
                        hit.add(names.get(0));
                        break;
                    }
                }
            }
            out.put(ref, hit);
        }
        return out;
    }

    private static String pct(int part, int whole) {
        return whole == 0 ? "-" : String.format(Locale.ROOT, "%.1f%% (%d/%d)", 100.0 * part / whole, part, whole);
    }

    private static int found(Map<Reference, List<String>> m) {
        return (int) m.values().stream().filter(v -> !v.isEmpty()).count();
    }

    /** Totals kept for the pooled rows. */
    private static final class Tally {
        int lmSource;
        int lmFinal;
        int lmTotal;
        int muSource;
        int muFinal;
        int muTotal;
        int lmGeoSource;
        int muGeoSource;
        int hybridLm;
        int hybridMu;
        int wpLm;
        int wpMu;
    }

    static String report(Map<String, Centre> centres, Path raw, Path control, Map<String, List<Reference>> references,
            Path ledgerFile) throws IOException {
        StringBuilder md = new StringBuilder("# Wikidata hybrid feasibility: offline evaluation (Phase 12.3C.1F)\n\n");
        md.append("Wikidata rows are structured CC0 data; Wikipedia geosearch rows (titles and coordinates only) are a separate, ")
                .append("non-CC0 source evaluated as its own arm. Selection rule (frozen before the first request): landmarks = ")
                .append("non-museum items by sitelink count desc, ties by QID, top ").append(LANDMARKS).append("; museums = museum ")
                .append("items by the same order, top ").append(MUSEUMS).append(".\n\n");
        detailMatches.setLength(0);
        Map<String, Map<String, Arm>> controlArms = RetrievalExperimentEvaluation.load(control, null, centres);
        Tally pooled = new Tally();
        StringBuilder detail = new StringBuilder();
        md.append("## Per destination\n\n| city | rows | valid QID | valid coords | in radius | duplicates | sitelinks | heritage | UNESCO | ")
                .append("label en | label local | label pt | any label | landmark source recall | landmark final recall | ")
                .append("museum source recall | museum final recall | usable of 20 | selected median m | max m | 1-km cells |\n")
                .append("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n");
        for (var city : ExperimentPlan.CITIES) {
            String label = city.label();
            Centre centre = centres.get(label);
            List<Row> rows = rows(Files.readAllBytes(raw.resolve("W1-" + label + ".json")));
            List<Reference> lmRefs = references.get(label).stream().filter(r -> r.interest() == Interest.LANDMARKS).toList();
            List<Reference> muRefs = references.get(label).stream().filter(r -> r.interest() == Interest.MUSEUMS).toList();
            int inRadius = (int) rows.stream().filter(r -> meters(centre, r.lat(), r.lon()) <= RADIUS + TOLERANCE).count();
            Set<String> seen = new HashSet<>();
            int duplicates = 0;
            for (Row r : rows) {
                String key = com.tripsync.planning.DestinationRules.fold(r.name()) + "|" + Math.round(r.lat() * 1500) + "|"
                        + Math.round(r.lon() * 1500);
                duplicates += seen.add(r.qid()) && seen.add(key) ? 0 : 1;
            }
            List<Row> landmarks = select(rows, false, LANDMARKS);
            List<Row> museums = select(rows, true, MUSEUMS);
            List<List<String>> all = rows.stream().map(Row::labels).filter(l -> !l.isEmpty()).toList();
            List<List<String>> selectedUnion = new ArrayList<>();
            landmarks.forEach(r -> selectedUnion.add(r.labels()));
            museums.forEach(r -> selectedUnion.add(r.labels()));
            var lmSource = matches(lmRefs, all);
            var muSource = matches(muRefs, all);
            var lmFinal = matches(lmRefs, selectedUnion);
            var muFinal = matches(muRefs, selectedUnion);
            List<Double> distances = landmarks.stream().map(r -> meters(centre, r.lat(), r.lon())).sorted().toList();
            long cells = landmarks.stream().map(r -> Math.round(r.lat() * 100) + "," + Math.round(r.lon() * 100)).distinct().count();
            int usable = (int) landmarks.stream().filter(r -> r.hasRealLabel() && Math.abs(r.lat()) <= 90 && Math.abs(r.lon()) <= 180)
                    .count();
            md.append(String.format(Locale.ROOT, "| %s (%s) | %d | %d/%d | %d/%d | %d/%d | %d | %s | %s | %s | %s | %s | %s | %s | %s | %s | %s | %s | %d | %d | %d |%n",
                    label, city.destinationClass(), rows.size(), rows.size(), rows.size(), rows.size(), rows.size(), inRadius,
                    rows.size(), duplicates, pct((int) rows.stream().filter(r -> r.sitelinks() != null).count(), rows.size()),
                    pct((int) rows.stream().filter(Row::heritage).count(), rows.size()),
                    pct((int) rows.stream().filter(Row::unesco).count(), rows.size()),
                    pct((int) rows.stream().filter(r -> r.en() != null).count(), rows.size()),
                    pct((int) rows.stream().filter(r -> r.local() != null).count(), rows.size()),
                    pct((int) rows.stream().filter(r -> r.pt() != null).count(), rows.size()),
                    pct((int) rows.stream().filter(Row::hasRealLabel).count(), rows.size()),
                    pct(found(lmSource), lmRefs.size()), pct(found(lmFinal), lmRefs.size()), pct(found(muSource), muRefs.size()),
                    pct(found(muFinal), muRefs.size()), usable, distances.isEmpty() ? 0 : Math.round(distances.get(distances.size() / 2)),
                    distances.isEmpty() ? 0 : Math.round(distances.get(distances.size() - 1)), cells));
            // The Geoapify control (saved first-run answers) and the Wikipedia arm, on the same references.
            Map<String, Arm> geo = controlArms.getOrDefault(label, Map.of());
            int lmGeo = geoSource(geo.get("control-landmarks"), lmRefs);
            int muGeo = geoSource(geo.get("control-museums"), muRefs);
            List<Wikipedia> wp = wikipedia(Files.readAllBytes(raw.resolve("W2-" + label + ".json")));
            List<List<String>> wpNames = wp.stream().map(w -> List.of(w.title())).toList();
            int wpLm = found(matches(lmRefs, wpNames));
            int wpMu = found(matches(muRefs, wpNames));
            // Hybrid view: the Wikidata snapshot together with the Geoapify control answers for the same interest.
            List<List<String>> hybrid = new ArrayList<>(all);
            if (geo.get("control-landmarks") != null) {
                geo.get("control-landmarks").pool().forEach(p -> hybrid.add(List.of(p.name())));
            }
            if (geo.get("control-museums") != null) {
                geo.get("control-museums").pool().forEach(p -> hybrid.add(List.of(p.name())));
            }
            int hybLm = found(matches(lmRefs, hybrid));
            int hybMu = found(matches(muRefs, hybrid));
            detail.append("| ").append(label).append(" | ").append(pct(lmGeo, lmRefs.size())).append(" | ")
                    .append(pct(found(lmSource), lmRefs.size())).append(" | ").append(pct(wpLm, lmRefs.size())).append(" | ")
                    .append(pct(hybLm, lmRefs.size())).append(" | ").append(pct(muGeo, muRefs.size())).append(" | ")
                    .append(pct(found(muSource), muRefs.size())).append(" | ").append(pct(wpMu, muRefs.size())).append(" | ")
                    .append(pct(hybMu, muRefs.size())).append(" | ").append(wp.size()).append(" |\n");
            if (city.destinationClass() == ExperimentPlan.DestinationClass.LARGE) {
                pooled.lmSource += found(lmSource);
                pooled.lmFinal += found(lmFinal);
                pooled.lmTotal += lmRefs.size();
                pooled.muSource += found(muSource);
                pooled.muFinal += found(muFinal);
                pooled.muTotal += muRefs.size();
                pooled.lmGeoSource += lmGeo;
                pooled.muGeoSource += muGeo;
                pooled.hybridLm += hybLm;
                pooled.hybridMu += hybMu;
                pooled.wpLm += wpLm;
                pooled.wpMu += wpMu;
            }
            md.append("");
            appendMatches(detailMatches, label, lmRefs, lmSource, rows);
            appendMatches(detailMatches, label, muRefs, muSource, rows);
        }
        md.append("\nSelected set size is 20 landmarks and 10 museums; usable = labelled, valid coordinates, QID valid. ")
                .append("Distances are from the saved destination centre.\n\n");
        md.append("## Source recall by arm (same frozen references, per destination)\n\n| city | Geoapify control landmarks | ")
                .append("Wikidata snapshot landmarks | Wikipedia geosearch landmarks | Wikidata+Geoapify landmarks | ")
                .append("Geoapify control museums | Wikidata museums | Wikipedia museums | Wikidata+Geoapify museums | Wikipedia rows |\n")
                .append("|---|---|---|---|---|---|---|---|---|---|\n").append(detail);
        md.append("\n## Pooled over the three large destinations (Paris, Lisbon, Kyoto)\n\n| measure | Geoapify control | ")
                .append("Wikidata snapshot | Wikipedia geosearch | Wikidata + Geoapify |\n|---|---|---|---|---|\n");
        md.append("| landmark source recall | ").append(pct(pooled.lmGeoSource, pooled.lmTotal)).append(" | ")
                .append(pct(pooled.lmSource, pooled.lmTotal)).append(" | ").append(pct(pooled.wpLm, pooled.lmTotal)).append(" | ")
                .append(pct(pooled.hybridLm, pooled.lmTotal)).append(" |\n");
        md.append("| landmark final recall (selected 20 + 10) | - | ").append(pct(pooled.lmFinal, pooled.lmTotal)).append(" | - | - |\n");
        md.append("| museum source recall | ").append(pct(pooled.muGeoSource, pooled.muTotal)).append(" | ")
                .append(pct(pooled.muSource, pooled.muTotal)).append(" | ").append(pct(pooled.wpMu, pooled.muTotal)).append(" | ")
                .append(pct(pooled.hybridMu, pooled.muTotal)).append(" |\n");
        md.append("| museum final recall (selected 20 + 10) | - | ").append(pct(pooled.muFinal, pooled.muTotal)).append(" | - | - |\n");
        md.append("\n## Reference matches to verify by hand (alias match; a hit may be a false substring match)\n\n")
                .append(detailMatches).append("\n");
        md.append(ledgerSection(ledgerFile));
        return md.toString();
    }

    private static final StringBuilder detailMatches = new StringBuilder();

    private static void appendMatches(StringBuilder to, String city, List<Reference> refs, Map<Reference, List<String>> m,
            List<Row> rows) {
        for (Reference ref : refs) {
            List<String> hits = m.get(ref);
            StringBuilder cell = new StringBuilder();
            for (Row r : rows) {
                if (r.labels().stream().anyMatch(l -> CandidateEvaluation.matches(ref, l))) {
                    cell.append(r.qid()).append(" \"").append(r.name()).append("\" (").append(r.sitelinks() == null ? "-" : r.sitelinks())
                            .append(" sitelinks)").append(r.museum() ? " [museum]" : "").append("; ");
                }
            }
            to.append("- ").append(city).append(" / ").append(ref.name()).append(" (").append(ref.interest().name().toLowerCase(Locale.ROOT))
                    .append("): ").append(hits.isEmpty() ? "NO MATCH" : cell.toString().strip()).append("\n");
        }
    }

    private static int geoSource(Arm arm, List<Reference> refs) {
        if (arm == null) {
            return 0;
        }
        return found(matches(refs, arm.pool().stream().map(p -> List.of(p.name())).toList()));
    }

    private static String ledgerSection(Path ledgerFile) throws IOException {
        JsonNode ledger = JSON.readTree(Files.readString(ledgerFile, StandardCharsets.UTF_8));
        StringBuilder md = new StringBuilder("## Requests, latency and reliability (ledger)\n\n| request | state | HTTP | bytes | rows | elapsed ms |\n")
                .append("|---|---|---|---|---|---|\n");
        int failures = 0;
        long total = 0;
        for (JsonNode e : ledger.path("entries")) {
            md.append("| ").append(e.path("id").asString()).append(" | ").append(e.path("state").asString()).append(" | ")
                    .append(e.path("http").asInt()).append(" | ").append(e.path("bytes").asInt()).append(" | ")
                    .append(e.path("returned").asInt()).append(" | ").append(e.path("elapsedMs").asLong()).append(" |\n");
            failures += "OK".equals(e.path("state").asString()) ? 0 : 1;
            total += e.path("elapsedMs").asLong();
        }
        int n = ledger.path("entries").size();
        md.append("\nTotal requests: ").append(n).append(" of ").append(ledger.path("maxRequests").asInt()).append("; failures: ")
                .append(failures).append("; status ").append(ledger.path("status").asString()).append("; mean latency ")
                .append(n == 0 ? 0 : total / n).append(" ms. Cost: 0 credits (no key, no billing).\n");
        return md.toString();
    }

    // ---- anonymised relevance sheet ------------------------------------------------------------------------------

    /**
     * Rows: the Wikidata landmark and museum selections and the Geoapify control landmarks (12) and museums (6), one row per
     * distinct place per city (same folded name), shuffled with the seed; the arm and rank live only in the key. Wikidata
     * rows show the LOCAL label when there is one (the convention Geoapify names follow), so the language does not reveal
     * the arm.
     */
    static void writeSheet(Map<String, Centre> centres, Path raw, Path control, Path dir, long seed) throws IOException {
        record Item(String city, String name, String key) {
        }
        Map<String, Item> items = new LinkedHashMap<>();
        Map<String, List<String>> offered = new LinkedHashMap<>();
        Map<String, Map<String, Arm>> controlArms = RetrievalExperimentEvaluation.load(control, null, centres);
        for (var city : ExperimentPlan.CITIES) {
            String label = city.label();
            Centre centre = centres.get(label);
            List<Row> rows = rows(Files.readAllBytes(raw.resolve("W1-" + label + ".json")));
            List<Row> picked = new ArrayList<>(select(rows, false, LANDMARKS));
            picked.addAll(select(rows, true, MUSEUMS));
            for (int rank = 0; rank < picked.size(); rank++) {
                Row r = picked.get(rank);
                String shown = r.local() != null ? r.local() : r.name();
                String key = label + "|" + com.tripsync.planning.DestinationRules.fold(shown);
                items.putIfAbsent(key, new Item(label, shown, key));
                offered.computeIfAbsent(key, k -> new ArrayList<>()).add("wikidata#" + (rank + 1) + ":" + r.qid());
            }
            for (var entry : Map.of("control-landmarks", Interest.LANDMARKS, "control-museums", Interest.MUSEUMS).entrySet()) {
                Arm arm = controlArms.getOrDefault(label, Map.of()).get(entry.getKey());
                if (arm == null) {
                    continue;
                }
                int size = entry.getValue() == Interest.LANDMARKS ? 12 : 6;
                var selected = CandidateRules.select(List.of(new Pool(entry.getValue(), arm.pool())), centre.latitude(),
                        centre.longitude(), ExperimentPlan.RADIUS_METERS, List.of(), size,
                        com.tripsync.planning.RankingStrategy.DEFAULT).set().candidates();
                for (int rank = 0; rank < selected.size(); rank++) {
                    String shown = selected.get(rank).name();
                    String key = label + "|" + com.tripsync.planning.DestinationRules.fold(shown);
                    items.putIfAbsent(key, new Item(label, shown, key));
                    offered.computeIfAbsent(key, k -> new ArrayList<>()).add("geoapify-control#" + (rank + 1));
                }
            }
        }
        List<Item> shuffled = new ArrayList<>(items.values());
        shuffled.sort(Comparator.comparing(Item::key));
        java.util.Collections.shuffle(shuffled, new Random(seed));
        StringBuilder csv = new StringBuilder("id,city,name,label\n");
        ObjectNode key = JSON.createObjectNode();
        key.put("seed", seed).put("note", "Keep apart from the rater: maps each id to the arms that offered the place.");
        ObjectNode map = key.putObject("items");
        int n = 0;
        for (Item item : shuffled) {
            String id = String.format(Locale.ROOT, "R%04d", ++n);
            csv.append(id).append(',').append(item.city()).append(',').append(quote(item.name())).append(",\n");
            ObjectNode entry = map.putObject(id);
            entry.put("city", item.city());
            offered.get(item.key()).forEach(entry.putArray("offered")::add);
        }
        Files.createDirectories(dir);
        Files.writeString(dir.resolve("relevance-sheet.csv"), csv.toString(), StandardCharsets.UTF_8);
        Files.writeString(dir.resolve("relevance-key.json"), JSON.writerWithDefaultPrettyPrinter().writeValueAsString(key),
                StandardCharsets.UTF_8);
        Files.writeString(dir.resolve("relevance-rubric.md"), RetrievalExperimentEvaluation.RUBRIC, StandardCharsets.UTF_8);
    }

    private static String quote(String text) {
        return "\"" + text.replace("\"", "\"\"").replace("\r", " ").replace("\n", " ") + "\"";
    }

    // ---- command line --------------------------------------------------------------------------------------------

    public static void main(String[] args) throws Exception {
        Path raw = null;
        Path control = null;
        Path centresDir = null;
        Path out = null;
        Path sheet = null;
        Path ledger = null;
        long seed = 1231L;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--raw" -> raw = Path.of(args[++i]);
                case "--ledger" -> ledger = Path.of(args[++i]);
                case "--control" -> control = Path.of(args[++i]);
                case "--centres" -> centresDir = Path.of(args[++i]);
                case "--out" -> out = Path.of(args[++i]);
                case "--sheet-dir" -> sheet = Path.of(args[++i]);
                case "--seed" -> seed = Long.parseLong(args[++i]);
                default -> throw new IllegalArgumentException("Unknown argument: " + args[i]);
            }
        }
        if (raw == null || control == null || centresDir == null || out == null || ledger == null) {
            System.err.println("usage: --raw DIR --ledger FILE --control DIR --centres DIR --out report.md [--sheet-dir DIR --seed N]");
            System.exit(2);
        }
        Map<String, Centre> centres = ExperimentRunner.loadCentres(centresDir);
        Files.writeString(out, report(centres, raw, control, CandidateEvaluation.references(), ledger), StandardCharsets.UTF_8);
        System.out.println("written " + out);
        if (sheet != null) {
            writeSheet(centres, raw, control, sheet, seed);
            System.out.println("written relevance sheet to " + sheet);
        }
    }
}
