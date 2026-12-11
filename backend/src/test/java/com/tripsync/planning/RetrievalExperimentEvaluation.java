package com.tripsync.planning;

import com.tripsync.places.CandidateProvider.FoundPlace;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.places.GeoapifyCandidates;
import com.tripsync.places.experiment.ExperimentLedger;
import com.tripsync.places.experiment.ExperimentLedger.Entry;
import com.tripsync.places.experiment.ExperimentPlan;
import com.tripsync.places.experiment.ExperimentPlan.City;
import com.tripsync.places.experiment.ExperimentPlan.DestinationClass;
import com.tripsync.places.experiment.ExperimentPlan.Quadrant;
import com.tripsync.places.experiment.ExperimentRunner;
import com.tripsync.places.experiment.ExperimentRunner.Centre;
import com.tripsync.planning.CandidateEvaluation.Reference;
import com.tripsync.planning.CandidateRules.Pool;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * OFFLINE EVALUATION OF THE RETRIEVAL EXPERIMENT (Phase 12.3C.1C). Reads saved answers only: no network, no key. It
 * works on a finished, a stopped or an interrupted experiment alike: whatever raw answers exist are evaluated, and
 * comparisons are made only over destinations where every compared arm exists ("equivalent reference sets").
 *
 * <p><b>Reference classification (frozen with {@code references.json}, SHA-256 in the docs).</b> The {@code interest}
 * field of each reference is its class: {@code landmarks} (monuments, churches, squares, castles, viewpoints),
 * {@code museums} (museums, galleries, cultural centres), plus {@code nature} and {@code food}. A landmark arm is judged
 * only against landmark references and a museum arm only against museum references: landmark recall and museum recall
 * are never mixed. Borderline items keep the class the frozen file gave them (for example Lisbon's Convento do Carmo is a
 * museum); they are not re-assigned after answers are seen.
 *
 * <p><b>Source versus final recall.</b> Source recall: the reference is among the usable, in-radius places of the arm's
 * answers (a miss is a RETRIEVAL failure). Final recall: it is among the {@value #FINAL_SIZE} places the production
 * ranking selects from that arm (a miss that is in the source is a RANKING failure).
 *
 * <p><b>Destination classes</b> come from {@link ExperimentPlan} (declared in advance); a request that returned fewer
 * than its limit does not make a destination sparse.
 *
 * <p><b>Independence limitations</b> (also in the docs): the reference lists were written by the same reviewer who built
 * the ranking, before the experiment's answers existed but after the first run's top lists were seen; relevance is a
 * single-reviewer judgement unless the anonymised sheets written by this tool are labelled by someone else.
 */
public final class RetrievalExperimentEvaluation {

    static final int FINAL_SIZE = 15;
    static final int AUDIT_SIZE = 12;
    static final int RADIUS = ExperimentPlan.RADIUS_METERS;
    private static final double TOLERANCE = 100;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** One arm of the comparison in one city: what a request (or the four quarters) returned. */
    record Arm(String name, String cityLabel, Interest interest, List<FoundPlace> pool, int returned, int unnamed,
            int outOfRadiusDropped, int duplicatesDropped, int credits, boolean counted, List<String> files) {
    }

    record Metrics(Arm arm, int usable, int sourceFound, int sourceTotal, int finalFound, int rankingFailures,
            int selectedLandmarks, int minor, double medianDistance, int subCategories, double spearman, int duplicates,
            Map<String, Boolean> found) {
    }

    private RetrievalExperimentEvaluation() {
    }

    // ---- loading -------------------------------------------------------------------------------------------------

    /** Reads the arms of every city that has answers. */
    static Map<String, Map<String, Arm>> load(Path control, Path experiment, Map<String, Centre> centres) throws IOException {
        Map<String, Map<String, Arm>> arms = new LinkedHashMap<>();
        ExperimentLedger ledger = experiment == null ? null : ExperimentLedger.read(experiment);
        for (City city : ExperimentPlan.CITIES) {
            Map<String, Arm> byName = new LinkedHashMap<>();
            Centre centre = centres.get(city.label());
            for (Interest interest : List.of(Interest.LANDMARKS, Interest.MUSEUMS, Interest.FOOD, Interest.NATURE)) {
                Path file = control.resolve(city.label() + "-" + interest.wireName() + ".json");
                if (Files.exists(file)) {
                    byName.put("control-" + interest.wireName(), arm("control", city, interest, List.of(file), centre, 1, true));
                }
            }
            if (experiment != null) {
                for (ExperimentPlan.Step step : ExperimentPlan.steps()) {
                    if (!step.city().equals(city) || step.quadrant() != null) {
                        continue;
                    }
                    // The original answer, or (after a controlled recovery) the one successful replacement attempt.
                    Entry entry = ledger == null ? null : ledger.entries().stream()
                            .filter(e -> (e.id().equals(step.id()) || e.id().equals(step.id() + "#2")) && e.state() == ExperimentLedger.State.OK)
                            .findFirst().orElse(null);
                    boolean replacement = entry != null && entry.id().endsWith("#2");
                    Path file = experiment.resolve("raw").resolve(replacement ? step.attemptFileName() : step.fileName());
                    // A stopped, failed or interrupted request may have saved an anomalous answer: it is not evidence.
                    boolean ok = ledger == null || entry != null;
                    if (Files.exists(file) && ok) {
                        byName.put(armName(step), arm(step.variant().name().toLowerCase(Locale.ROOT), city, step.interest(),
                                List.of(file), centre, entry == null ? step.worstCredits() : entry.max(), entry != null));
                    }
                }
                List<Path> quarters = new ArrayList<>();
                int credits = 0;
                boolean counted = ledger != null;
                for (Quadrant quadrant : Quadrant.values()) {
                    Path file = experiment.resolve("raw").resolve(city.label() + "-D-" + quadrant + ".json");
                    final String id = city.label() + "-D-" + quadrant;
                    boolean ok = ledger == null || ledger.entries().stream()
                            .anyMatch(e -> e.id().equals(id) && e.state() == ExperimentLedger.State.OK);
                    if (Files.exists(file) && ok) {
                        quarters.add(file);
                        credits += ledger == null ? 1 : ledger.entries().stream().filter(e -> e.id().equals(id)).mapToInt(Entry::max).sum();
                    }
                }
                if (quarters.size() == Quadrant.values().length) { // a partial set of quarters is not an arm
                    byName.put("quadrants-landmarks", arm("quadrants", city, Interest.LANDMARKS, quarters, centre, credits, counted));
                }
            }
            if (!byName.isEmpty()) {
                arms.put(city.label(), byName);
            }
        }
        return arms;
    }

    private static String armName(ExperimentPlan.Step step) {
        String variant = step.variant().name().toLowerCase(Locale.ROOT);
        return switch (step.variant()) {
            case SHOPPING, NIGHTLIFE, MUSEUMS, FOOD, NATURE -> variant + "-named";
            default -> variant + "-landmarks";
        };
    }

    /**
     * Parses the files of an arm. Places beyond the circle (the corners of a square filter, or anything the provider
     * sent outside it) are removed HERE and counted, never silently kept; places repeated across files (the quarters
     * share their edges) are removed once and counted.
     */
    static Arm arm(String name, City city, Interest interest, List<Path> files, Centre centre, int credits, boolean counted)
            throws IOException {
        List<FoundPlace> pool = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        int returned = 0;
        int unnamed = 0;
        int outside = 0;
        int duplicates = 0;
        for (Path file : files) {
            byte[] bytes = Files.readAllBytes(file);
            JsonNode root = JSON.readTree(bytes);
            JsonNode features = root == null ? null : root.get("features");
            if (features == null || !features.isArray()) {
                throw new IOException("Not a feature collection: " + file.getFileName());
            }
            for (JsonNode feature : features) {
                returned++;
                JsonNode featureName = feature.path("properties").get("name");
                unnamed += featureName == null || !featureName.isString() ? 1 : 0;
            }
            PlacesAnswer answer = GeoapifyCandidates.places(bytes);
            for (FoundPlace place : answer.places()) {
                if (CandidateRules.distance(centre.latitude(), centre.longitude(), place.latitude(), place.longitude())
                        > RADIUS + TOLERANCE) {
                    outside++;
                } else if (!seen.add(place.placeId() != null ? place.placeId() : place.name() + place.latitude())) {
                    duplicates++;
                } else {
                    pool.add(place);
                }
            }
        }
        return new Arm(name, city.label(), interest, pool, returned, unnamed, outside, duplicates, credits, counted,
                files.stream().map(f -> f.getFileName().toString()).toList());
    }

    // ---- measurement ---------------------------------------------------------------------------------------------

    static Metrics measure(Arm arm, Centre centre, List<Reference> classReferences) {
        List<Pool> pools = List.of(new Pool(arm.interest(), arm.pool()));
        CandidateRules.Result result = CandidateRules.select(pools, centre.latitude(), centre.longitude(), RADIUS, List.of(),
                FINAL_SIZE, RankingStrategy.DEFAULT);
        List<Candidate> selected = result.set().candidates();
        Map<String, FoundPlace> index = new HashMap<>();
        arm.pool().forEach(p -> index.putIfAbsent(p.placeId(), p));
        Map<String, Boolean> found = new LinkedHashMap<>();
        int source = 0;
        int fin = 0;
        int ranking = 0;
        for (Reference ref : classReferences) {
            boolean inSource = arm.pool().stream().anyMatch(p -> CandidateEvaluation.matches(ref, p.name()));
            boolean inFinal = selected.stream().anyMatch(c -> CandidateEvaluation.matches(ref, c.name()));
            source += inSource ? 1 : 0;
            fin += inFinal ? 1 : 0;
            ranking += inSource && !inFinal ? 1 : 0;
            found.put(ref.name(), inSource);
        }
        int minor = 0;
        for (Candidate c : selected) {
            FoundPlace p = index.get(c.placeId());
            boolean memorial = p != null && p.categories().stream().anyMatch(x -> x.startsWith("tourism.sights.memorial")
                    || x.startsWith("tourism.attraction.artwork"));
            minor += arm.interest() == Interest.LANDMARKS && memorial && !p.wikipedia() && !p.heritage() ? 1 : 0;
        }
        List<Integer> distances = selected.stream().map(Candidate::distanceMeters).sorted().toList();
        double median = distances.isEmpty() ? 0 : distances.get(distances.size() / 2);
        long subs = selected.stream().map(Candidate::subCategory).distinct().count();
        return new Metrics(arm, arm.pool().size(), source, classReferences.size(), fin, ranking,
                arm.interest() == Interest.LANDMARKS ? selected.size() : 0, minor, median, (int) subs,
                spearman(arm.pool(), centre), CandidateEvaluation.audit(selected), found);
    }

    /** Rank correlation of the provider's order with the distance from the centre: 1 means strictly nearest-first. */
    static double spearman(List<FoundPlace> places, Centre centre) {
        int n = places.size();
        if (n < 3) {
            return Double.NaN;
        }
        double[] distance = places.stream().mapToDouble(p -> CandidateRules.distance(centre.latitude(), centre.longitude(),
                p.latitude(), p.longitude())).toArray();
        double[] ranks = ranks(distance);
        double mean = (n + 1) / 2.0;
        double num = 0;
        double a = 0;
        double b = 0;
        for (int i = 0; i < n; i++) {
            double order = i + 1;
            num += (order - mean) * (ranks[i] - mean);
            a += (order - mean) * (order - mean);
            b += (ranks[i] - mean) * (ranks[i] - mean);
        }
        return a == 0 || b == 0 ? Double.NaN : num / Math.sqrt(a * b);
    }

    private static double[] ranks(double[] values) {
        Integer[] idx = new Integer[values.length];
        for (int i = 0; i < idx.length; i++) {
            idx[i] = i;
        }
        java.util.Arrays.sort(idx, Comparator.comparingDouble(i -> values[i]));
        double[] ranks = new double[values.length];
        int i = 0;
        while (i < idx.length) {
            int j = i;
            while (j + 1 < idx.length && values[idx[j + 1]] == values[idx[i]]) {
                j++;
            }
            for (int k = i; k <= j; k++) {
                ranks[idx[k]] = (i + j) / 2.0 + 1;
            }
            i = j + 1;
        }
        return ranks;
    }

    // ---- the report ----------------------------------------------------------------------------------------------

    private static List<Reference> refs(Map<String, List<Reference>> all, String city, Interest interest) {
        return all.getOrDefault(city, List.of()).stream().filter(r -> r.interest() == interest).toList();
    }

    static String pct(int part, int whole) {
        return whole == 0 ? "-" : String.format(Locale.ROOT, "%.1f%% (%d/%d)", 100.0 * part / whole, part, whole);
    }

    private static String armKey(Arm arm) {
        if (arm.name().equals("control")) {
            return "control-" + arm.interest().wireName();
        }
        if (arm.name().equals("quadrants")) {
            return "quadrants-landmarks";
        }
        return arm.name() + "-" + (arm.interest() == Interest.LANDMARKS ? "landmarks" : "named");
    }

    /** Metrics of every arm, keyed city then arm. */
    static Map<String, Map<String, Metrics>> measureAll(Map<String, Map<String, Arm>> arms, Map<String, Centre> centres,
            Map<String, List<Reference>> references) {
        Map<String, Map<String, Metrics>> metrics = new LinkedHashMap<>();
        for (var city : arms.entrySet()) {
            for (Arm arm : city.getValue().values()) {
                metrics.computeIfAbsent(city.getKey(), k -> new LinkedHashMap<>()).put(armKey(arm),
                        measure(arm, centres.get(city.getKey()), refs(references, city.getKey(), arm.interest())));
            }
        }
        return metrics;
    }

    /** The whole report as markdown. */
    static String report(Map<String, Map<String, Arm>> arms, Map<String, Centre> centres,
            Map<String, List<Reference>> references, ExperimentLedger ledger) {
        StringBuilder md = new StringBuilder("# Retrieval experiment: offline evaluation\n\n");
        md.append("Experiment status: ").append(ledger == null ? "no ledger (control only)" : ledger.stopped()
                ? "STOPPED (" + ledger.stopReason() + ")" : ledger.inFlight() ? "INTERRUPTED (a request has no outcome)"
                : "ACTIVE or complete" + (ledger.recoveries() > 0 ? " after a recovery that lifted " + ledger.stopHistory() : "")).append("; credits counted ")
                .append(ledger == null ? "-" : ledger.creditsMin() + " to " + ledger.creditsMax()).append(" of ")
                .append(ExperimentPlan.MAX_CREDITS).append(".\n\n");
        if (ledger != null) {
            md.append("Requests, credits (min-max) and observed latency (monotonic clock; -1 = not recorded):\n\n");
            md.append("| request | state | returned | credits | elapsed ms | note |\n|---|---|---|---|---|---|\n");
            for (Entry e : ledger.entries()) {
                md.append("| ").append(e.id()).append(" | ").append(e.state()).append(" | ").append(e.returned()).append(" | ")
                        .append(e.min()).append("-").append(e.max()).append(" | ").append(e.elapsedMillis()).append(" | ")
                        .append(e.note()).append(" |\n");
            }
            md.append("\nControlled recoveries used: ").append(ledger.recoveries()).append(" of 1.\n\n");
        }
        md.append("Destination classes (declared in advance): ").append(ExperimentPlan.CITIES.stream().map(c -> c.label() + "="
                + c.destinationClass()).collect(Collectors.joining(", "))).append(".\n\n");
        md.append("Reference classes: ").append(references.entrySet().stream().map(e -> e.getKey() + " landmarks="
                + refs(references, e.getKey(), Interest.LANDMARKS).size() + " museums=" + refs(references, e.getKey(),
                Interest.MUSEUMS).size()).collect(Collectors.joining("; "))).append(".\n\n");

        Map<String, Map<String, Metrics>> metrics = measureAll(arms, centres, references);
        md.append("## Per destination and arm\n\n| city (class) | arm | interest | credits | returned | usable (in radius, named) | "
                + "usable/returned | unnamed in answer | out-of-radius dropped | duplicates dropped | source recall | final recall "
                + "(top " + FINAL_SIZE + ") | ranking failures | minor share | median m | order~distance (Spearman) | dup audit |\n"
                + "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n");
        for (var city : metrics.entrySet()) {
            DestinationClass dc = ExperimentPlan.CITIES.stream().filter(c -> c.label().equals(city.getKey())).findFirst()
                    .orElseThrow().destinationClass();
            for (Metrics m : city.getValue().values()) {
                Arm a = m.arm();
                md.append("| ").append(city.getKey()).append(" (").append(dc).append(") | ").append(a.name()).append(" | ")
                        .append(a.interest().wireName()).append(" | ").append(a.credits()).append(a.counted() ? "" : "*")
                        .append(" | ").append(a.returned()).append(" | ").append(m.usable()).append(" | ")
                        .append(pct(m.usable(), a.returned())).append(" | ").append(a.unnamed()).append(" | ")
                        .append(a.outOfRadiusDropped()).append(" | ").append(a.duplicatesDropped()).append(" | ")
                        .append(m.sourceTotal() == 0 ? "-" : pct(m.sourceFound(), m.sourceTotal())).append(" | ")
                        .append(m.sourceTotal() == 0 ? "-" : pct(m.finalFound(), m.sourceTotal())).append(" | ")
                        .append(m.rankingFailures()).append(" | ").append(m.selectedLandmarks() == 0 ? "-" : pct(m.minor(),
                                m.selectedLandmarks())).append(" | ").append((int) m.medianDistance()).append(" | ")
                        .append(Double.isNaN(m.spearman()) ? "-" : String.format(Locale.ROOT, "%.2f", m.spearman()))
                        .append(" | ").append(m.duplicates()).append(" |\n");
            }
        }
        md.append("\n`*` credits not counted by a ledger (control: 1 credit per request; or a worst case).\n\n");

        // Pooled, over EQUIVALENT reference sets: only the cities where every compared arm exists.
        md.append("## Pooled landmark comparison over equivalent reference sets\n\n");
        List<String> landmarkArms = List.of("control-landmarks", "l1-landmarks", "l2-landmarks", "l3-landmarks", "l4-landmarks");
        List<String> core = ExperimentPlan.CITIES.stream().filter(c -> c.destinationClass() == DestinationClass.LARGE)
                .map(City::label).filter(c -> metrics.containsKey(c) && metrics.get(c).keySet().containsAll(landmarkArms))
                .toList();
        md.append("Large destinations having every arm (control, L1, L2, L3, L4): ").append(core.isEmpty() ? "none yet" : core)
                .append(". Pooled over those only; the same landmark references for every arm.\n\n");
        md.append("| arm | credits (pooled) | source recall | final recall | usable/returned | minor share | blind relevance |\n"
                + "|---|---|---|---|---|---|---|\n");
        if (!core.isEmpty()) {
            for (String arm : landmarkArms) {
                md.append(pooledRow(arm, core, metrics));
            }
        }
        List<String> sparse = ExperimentPlan.CITIES.stream().filter(c -> c.destinationClass() == DestinationClass.SPARSE)
                .map(City::label).filter(metrics::containsKey).toList();
        md.append("\n## Sparse destination (declared), judged on honesty: what exists, not padded\n\n");
        for (String city : sparse) {
            md.append("- ").append(city).append(": ").append(metrics.get(city).values().stream()
                    .filter(m -> m.arm().interest() == Interest.LANDMARKS).map(m -> m.arm().name() + " returned "
                            + m.arm().returned() + " usable " + m.usable()).collect(Collectors.joining("; "))).append("\n");
        }
        md.append("\n## Quadrants (compared with the other arms of the same city, not pooled)\n\n");
        for (var city : metrics.entrySet()) {
            Metrics q = city.getValue().get("quadrants-landmarks");
            if (q != null) {
                md.append("- ").append(city.getKey()).append(": returned ").append(q.arm().returned())
                        .append(", out-of-radius dropped ").append(q.arm().outOfRadiusDropped())
                        .append(", duplicates across edges ").append(q.arm().duplicatesDropped()).append(", usable ")
                        .append(q.usable()).append(", source recall ").append(pct(q.sourceFound(), q.sourceTotal()))
                        .append(", credits ").append(q.arm().credits()).append("\n");
            }
        }
        md.append("\n## Museum recall (a separate class, never mixed with landmark recall)\n\n");
        for (var city : metrics.entrySet()) {
            for (Metrics m : city.getValue().values()) {
                if (m.arm().interest() == Interest.MUSEUMS) {
                    md.append("- ").append(city.getKey()).append(" ").append(m.arm().name()).append(": source ")
                            .append(pct(m.sourceFound(), m.sourceTotal())).append(", final ")
                            .append(pct(m.finalFound(), m.sourceTotal())).append("\n");
                }
            }
        }
        md.append("\n## Decision rule (thresholds are never lowered)\n\n").append(decision(core, metrics, landmarkArms));
        return md.toString();
    }

    private static String pooledRow(String arm, List<String> cities, Map<String, Map<String, Metrics>> metrics) {
        int found = 0;
        int fin = 0;
        int total = 0;
        int usable = 0;
        int returned = 0;
        int minor = 0;
        int selected = 0;
        int credits = 0;
        for (String city : cities) {
            Metrics m = metrics.get(city).get(arm);
            found += m.sourceFound();
            fin += m.finalFound();
            total += m.sourceTotal();
            usable += m.usable();
            returned += m.arm().returned();
            minor += m.minor();
            selected += m.selectedLandmarks();
            credits += m.arm().credits();
        }
        return "| " + arm + " | " + credits + " | " + pct(found, total) + " | " + pct(fin, total) + " | "
                + pct(usable, returned) + " | " + pct(minor, selected) + " | PENDING (not labelled) |\n";
    }

    /** The pre-agreed rule, applied. A criterion that cannot be measured is reported as such, never passed. */
    private static String decision(List<String> core, Map<String, Map<String, Metrics>> metrics, List<String> arms) {
        StringBuilder md = new StringBuilder();
        md.append("A landmark arm is adopted only if, over the large destinations: landmark source recall >= 60%, usable >= 75% "
                + "of returned (15 of 20), minor share <= 20%, blind relevance >= 80%, cost <= 3 credits per interest; the full "
                + "gates also need museum source recall >= 60%.\n\n");
        if (core.isEmpty()) {
            return md.append("No large destination has every arm yet: nothing can be decided.\n").toString();
        }
        md.append("| arm | landmark recall >= 60% | usable >= 75% | minor <= 20% | relevance >= 80% | cost <= 3 credits/interest "
                + "| verdict |\n|---|---|---|---|---|---|---|\n");
        for (String arm : arms.subList(1, arms.size())) {
            int found = 0;
            int total = 0;
            int usable = 0;
            int returned = 0;
            int minor = 0;
            int selected = 0;
            int maxCredits = 0;
            for (String city : core) {
                Metrics m = metrics.get(city).get(arm);
                found += m.sourceFound();
                total += m.sourceTotal();
                usable += m.usable();
                returned += m.arm().returned();
                minor += m.minor();
                selected += m.selectedLandmarks();
                maxCredits = Math.max(maxCredits, m.arm().credits());
            }
            boolean recall = total > 0 && found * 100 >= 60 * total;
            boolean use = returned > 0 && usable * 100 >= 75 * returned;
            boolean minorOk = selected > 0 && minor * 100 <= 20 * selected;
            boolean cost = maxCredits <= 3;
            md.append("| ").append(arm).append(" | ").append(recall ? "yes" : "NO").append(" | ").append(use ? "yes" : "NO")
                    .append(" | ").append(minorOk ? "yes" : "NO").append(" | PENDING | ").append(cost ? "yes" : "NO")
                    .append(" | ").append(recall && use && minorOk && cost
                            ? "candidate: pending blind relevance and museum recall" : "not adopted").append(" |\n");
        }
        return md.toString();
    }

    // ---- anonymised, randomised sheets for human relevance assessment -------------------------------------------

    private record Item(String city, String name, String key) {
    }

    /**
     * Writes {@code relevance-sheet.csv} (no arm labels, shuffled, one row per distinct place), {@code relevance-key.json}
     * (which arm offered each place at which rank: kept apart from the rater) and the rubric. The shuffle is seeded and
     * the seed is recorded in the key, so the sheet can be regenerated identically.
     */
    static void writeRelevanceSheet(Map<String, Map<String, Arm>> arms, Map<String, Centre> centres, Path dir, long seed)
            throws IOException {
        Map<String, Item> items = new LinkedHashMap<>();
        Map<String, List<String>> offered = new HashMap<>();
        for (var city : arms.entrySet()) {
            for (Arm arm : city.getValue().values()) {
                if (arm.interest() != Interest.LANDMARKS) {
                    continue;
                }
                Centre centre = centres.get(city.getKey());
                var selected = CandidateRules.select(List.of(new Pool(Interest.LANDMARKS, arm.pool())), centre.latitude(),
                        centre.longitude(), RADIUS, List.of(), AUDIT_SIZE, RankingStrategy.DEFAULT).set().candidates();
                for (int rank = 0; rank < selected.size(); rank++) {
                    Candidate c = selected.get(rank);
                    String key = city.getKey() + "|" + (c.placeId() != null ? c.placeId() : DestinationRules.fold(c.name()));
                    items.putIfAbsent(key, new Item(city.getKey(), c.name(), key));
                    offered.computeIfAbsent(key, k -> new ArrayList<>()).add(arm.name() + "#" + (rank + 1));
                }
            }
        }
        List<Item> shuffled = new ArrayList<>(items.values());
        shuffled.sort(Comparator.comparing(Item::key)); // a stable start, so the seed alone decides the order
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
        Files.writeString(dir.resolve("relevance-rubric.md"), RUBRIC, StandardCharsets.UTF_8);
    }

    static final String RUBRIC = """
            # Relevance rubric (label each row Y or N in the last column)

            Judge each place by its name, the city and your own knowledge (look it up if needed). You are not told which
            retrieval strategy offered it, in which order, or whether it was offered more than once.

            Y (relevant): a visitor planning sightseeing in this city could plausibly add it as a stop: a notable building,
            church, castle, square, gate, tower, bridge, fountain, viewpoint, archaeological site, historic monument or
            memorial of real significance.

            N (not relevant): a plaque or minor memorial, a small statue of no particular fame, an office or administrative
            building, an advertising sign, a bare street object, a shop or restaurant listed as a sight, a duplicate of
            another row, or a place you cannot identify as visitable.

            Leave no row blank. Use N when unsure, and do not change a label after seeing the key.
            """;

    private static String quote(String text) {
        return "\"" + text.replace("\"", "\"\"").replace("\r", " ").replace("\n", " ") + "\"";
    }

    /**
     * Relevance per arm and city ({@code city|arm} to {yes, total}) from a labelled sheet and the key. A blank label is
     * an error unless {@code allowIncomplete}.
     */
    static Map<String, int[]> scoreRelevance(List<String> labelledLines, JsonNode key, boolean allowIncomplete) {
        Map<String, String> labels = new HashMap<>();
        for (String line : labelledLines.subList(1, labelledLines.size())) {
            int comma = line.indexOf(',');
            if (line.isBlank() || comma < 0) {
                continue; // a trailing blank line from a spreadsheet round trip
            }
            labels.put(line.substring(0, comma), line.substring(line.lastIndexOf(',') + 1).strip().toUpperCase(Locale.ROOT));
        }
        Map<String, int[]> perArm = new TreeMap<>();
        for (var item : key.get("items").properties()) {
            String label = labels.getOrDefault(item.getKey(), "");
            if (!label.equals("Y") && !label.equals("N")) {
                if (!allowIncomplete) {
                    throw new IllegalArgumentException("Unlabelled row " + item.getKey());
                }
                continue;
            }
            for (JsonNode offered : item.getValue().get("offered")) {
                String text = offered.asString();
                String arm = item.getValue().get("city").asString() + "|" + text.substring(0, text.indexOf('#'));
                int[] counts = perArm.computeIfAbsent(arm, k -> new int[2]);
                counts[0] += label.equals("Y") ? 1 : 0;
                counts[1]++;
            }
        }
        return perArm;
    }

    // ---- command line --------------------------------------------------------------------------------------------

    /**
     * {@code --control DIR --centres DIR [--experiment DIR] --out report.md [--sheet-dir DIR --seed N]}, or
     * {@code --score-relevance labelled.csv --key relevance-key.json}.
     */
    public static void main(String[] args) throws Exception {
        Path control = null;
        Path centresDir = null;
        Path experiment = null;
        Path out = null;
        Path sheet = null;
        Path labelled = null;
        Path keyFile = null;
        long seed = 1231L;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--control" -> control = Path.of(args[++i]);
                case "--centres" -> centresDir = Path.of(args[++i]);
                case "--experiment" -> experiment = Path.of(args[++i]);
                case "--out" -> out = Path.of(args[++i]);
                case "--sheet-dir" -> sheet = Path.of(args[++i]);
                case "--seed" -> seed = Long.parseLong(args[++i]);
                case "--score-relevance" -> labelled = Path.of(args[++i]);
                case "--key" -> keyFile = Path.of(args[++i]);
                default -> throw new IllegalArgumentException("Unknown argument: " + args[i]);
            }
        }
        if (labelled != null) {
            var scores = scoreRelevance(Files.readAllLines(labelled, StandardCharsets.UTF_8),
                    JSON.readTree(Files.readString(keyFile, StandardCharsets.UTF_8)), false);
            scores.forEach((arm, c) -> System.out.println(arm + ": " + pct(c[0], c[1])));
            return;
        }
        if (control == null || centresDir == null || out == null) {
            System.err.println("usage: --control DIR --centres DIR [--experiment DIR] --out report.md [--sheet-dir DIR --seed N]");
            System.exit(2);
        }
        Map<String, Centre> centres = ExperimentRunner.loadCentres(centresDir);
        Map<String, Map<String, Arm>> arms = load(control, experiment, centres);
        ExperimentLedger ledger = experiment == null ? null : ExperimentLedger.read(experiment);
        Files.writeString(out, report(arms, centres, CandidateEvaluation.references(), ledger), StandardCharsets.UTF_8);
        System.out.println("written " + out);
        if (sheet != null) {
            writeRelevanceSheet(arms, centres, sheet, seed);
            System.out.println("written relevance sheet to " + sheet);
        }
    }
}
