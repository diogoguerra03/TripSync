package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.places.experiment.ExperimentLedger;
import com.tripsync.places.experiment.ExperimentPlan;
import com.tripsync.places.experiment.ExperimentRunner.Centre;
import com.tripsync.planning.CandidateEvaluation.Reference;
import com.tripsync.planning.RetrievalExperimentEvaluation.Arm;
import com.tripsync.planning.RetrievalExperimentEvaluation.Metrics;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The offline evaluation of the retrieval experiment, on synthetic answers written by the test: the reference
 * classification, source against final recall, equivalent comparison sets, the boundary of the square requests,
 * interrupted experiments, declared (not inferred) sparseness, and the anonymised relevance sheets.
 */
class RetrievalExperimentEvaluationTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Map<String, Centre> CENTRES = Map.of("paris", new Centre(48.8534, 2.3488),
            "lisbon", new Centre(38.7077, -9.1365), "kyoto", new Centre(35.0116, 135.7681), "obidos", new Centre(39.3616, -9.1572));

    @TempDir
    Path work;
    private Path control;
    private Path experiment;
    private Map<String, List<Reference>> references;

    @BeforeEach
    void setUp() throws Exception {
        control = Files.createDirectories(work.resolve("control"));
        experiment = Files.createDirectories(work.resolve("experiment").resolve("raw")).getParent();
        references = CandidateEvaluation.references();
    }

    /** A feature of an answer: name, offsets in metres east and north of the centre, categories. */
    private static String feature(String id, String name, Centre c, double east, double north, boolean wiki, String... categories) {
        double lat = c.latitude() + north / 111_320.0;
        double lon = c.longitude() + east / (111_320.0 * Math.cos(Math.toRadians(c.latitude())));
        StringBuilder cats = new StringBuilder();
        for (String category : categories) {
            cats.append(cats.length() == 0 ? "" : ",").append('"').append(category).append('"');
        }
        return "{\"type\":\"Feature\",\"properties\":{\"name\":" + JSON.writeValueAsString(name) + ",\"lat\":" + lat + ",\"lon\":" + lon
                + ",\"place_id\":\"" + id + "\",\"datasource\":{\"attribution\":\"© OpenStreetMap contributors\"},\"categories\":["
                + cats + "]" + (wiki ? ",\"wiki_and_media\":{\"wikipedia\":\"fr:X\"}" : "") + "}}";
    }

    private static void write(Path file, String... features) throws IOException {
        Files.createDirectories(file.getParent());
        Files.writeString(file, "{\"type\":\"FeatureCollection\",\"features\":[" + String.join(",", features) + "]}",
                StandardCharsets.UTF_8);
    }

    private Arm arm(String name, String city, Interest interest, String file) throws IOException {
        return RetrievalExperimentEvaluation.arm(name, ExperimentPlan.CITIES.stream().filter(c -> c.label().equals(city)).findFirst()
                .orElseThrow(), interest, List.of(Path.of(file)), CENTRES.get(city), 1, true);
    }

    // --- the frozen references and their classification ---

    @Test
    void theReferenceFileIsUnchangedSinceItWasFrozen() throws Exception {
        try (var in = CandidateEvaluation.class.getResourceAsStream("/candidate-eval/references.json")) {
            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(in.readAllBytes()));

            assertThat(hash).isEqualTo("f24eaef1223a66491d922237abfe8e4744851e2f9fa8ffca2f5d5a1fe4a85d5a");
        }
    }

    @Test
    void theReferenceClassesAreExplicitAndEveryCityHasLandmarkAndMuseumReferences() {
        for (String city : List.of("paris", "lisbon", "kyoto", "obidos")) {
            List<Reference> all = references.get(city);

            assertThat(all.stream().filter(r -> r.interest() == Interest.LANDMARKS)).isNotEmpty();
            assertThat(all.stream().filter(r -> r.interest() == Interest.MUSEUMS)).isNotEmpty();
            assertThat(all).allMatch(r -> List.of(Interest.LANDMARKS, Interest.MUSEUMS, Interest.NATURE, Interest.FOOD)
                    .contains(r.interest()));
        }
    }

    @Test
    void aLandmarkArmIsJudgedOnlyAgainstLandmarkReferencesAndAMuseumArmOnlyAgainstMuseumReferences() throws Exception {
        Centre paris = CENTRES.get("paris");
        // A museum (Louvre, a museum reference) sits in a LANDMARK answer, and a landmark (Tour Eiffel) in a MUSEUM answer.
        write(control.resolve("paris-landmarks.json"), feature("a", "Musée du Louvre", paris, 500, 100, true, "tourism.sights"),
                feature("b", "Tour Eiffel", paris, 3000, -500, true, "tourism.sights.tower"));
        write(control.resolve("paris-museums.json"), feature("c", "Musée d'Orsay", paris, 900, 0, true, "entertainment.museum"),
                feature("d", "Tour Eiffel", paris, 3000, -500, true, "entertainment.museum"));

        Metrics landmarks = RetrievalExperimentEvaluation.measure(arm("control", "paris", Interest.LANDMARKS,
                control.resolve("paris-landmarks.json").toString()), paris, references.get("paris").stream()
                .filter(r -> r.interest() == Interest.LANDMARKS).toList());
        Metrics museums = RetrievalExperimentEvaluation.measure(arm("control", "paris", Interest.MUSEUMS,
                control.resolve("paris-museums.json").toString()), paris, references.get("paris").stream()
                .filter(r -> r.interest() == Interest.MUSEUMS).toList());

        assertThat(landmarks.found()).containsEntry("Eiffel Tower", true).doesNotContainKey("Louvre");
        assertThat(museums.found()).containsEntry("Musée d'Orsay", true).doesNotContainKey("Eiffel Tower");
        assertThat(landmarks.sourceTotal()).isEqualTo(landmarkCount("paris"));
        assertThat(museums.sourceTotal()).isEqualTo(museumCount("paris"));
    }

    private int landmarkCount(String city) {
        return (int) references.get(city).stream().filter(r -> r.interest() == Interest.LANDMARKS).count();
    }

    private int museumCount(String city) {
        return (int) references.get(city).stream().filter(r -> r.interest() == Interest.MUSEUMS).count();
    }

    // --- source recall versus final recall ---

    @Test
    void aReferenceInTheSourceButNotInTheSelectedSetIsARankingFailureAndOneAbsentFromTheSourceIsARetrievalFailure()
            throws Exception {
        Centre paris = CENTRES.get("paris");
        List<String> features = new ArrayList<>();
        for (int i = 0; i < 30; i++) { // 30 strong places, so the selection of 15 cannot hold everything
            features.add(feature("p" + i, "Famous Hall " + i, paris, 100 + i * 20, 0, true, "tourism.sights"));
        }
        // A reference present in the source but ranked low: plain category, no metadata, in the same square as the others.
        features.add(feature("pantheon", "Panthéon", paris, 900, 0, false, "tourism.sights"));
        write(control.resolve("paris-landmarks.json"), features.toArray(new String[0]));

        Metrics m = RetrievalExperimentEvaluation.measure(arm("control", "paris", Interest.LANDMARKS,
                control.resolve("paris-landmarks.json").toString()), paris, references.get("paris").stream()
                .filter(r -> r.interest() == Interest.LANDMARKS).toList());

        assertThat(m.found()).containsEntry("Panthéon", true).containsEntry("Eiffel Tower", false);
        assertThat(m.sourceFound()).isEqualTo(1);
        assertThat(m.finalFound()).isZero();
        assertThat(m.rankingFailures()).isEqualTo(1); // Panthéon: in the source, not selected
        // The Eiffel Tower is absent from the source: nothing in the ranking could have returned it.
        assertThat(m.sourceTotal() - m.sourceFound()).isEqualTo(landmarkCount("paris") - 1);
    }

    // --- the boundary of the square requests ---

    @Test
    void placesBeyondTheCircleInTheCornersOfASquareAreDroppedAndCountedAndEdgeDuplicatesAreRemovedOnce() throws Exception {
        Centre paris = CENTRES.get("paris");
        write(control.resolve("x.json"));
        Path ne = work.resolve("ne.json");
        Path nw = work.resolve("nw.json");
        write(ne, feature("in", "Inside Place", paris, 3000, 3000, false, "tourism.sights"),
                feature("corner", "Corner Place", paris, 7900, 7900, false, "tourism.sights"),
                feature("edge", "Edge Place", paris, 10, 4000, false, "tourism.sights"));
        write(nw, feature("edge", "Edge Place", paris, 10, 4000, false, "tourism.sights"),
                feature("in2", "Other Place", paris, -3000, 2000, false, "tourism.sights"));

        Arm arm = RetrievalExperimentEvaluation.arm("quadrants", ExperimentPlan.PARIS, Interest.LANDMARKS, List.of(ne, nw), paris, 2, true);

        assertThat(arm.returned()).isEqualTo(5);
        assertThat(arm.outOfRadiusDropped()).isEqualTo(1); // 11 km away: never silently kept
        assertThat(arm.duplicatesDropped()).isEqualTo(1);
        assertThat(arm.pool()).extracting(p -> p.name()).containsExactlyInAnyOrder("Inside Place", "Edge Place", "Other Place");
    }

    // --- declared sparseness, equivalent sets, interrupted experiments ---

    @Test
    void aLargeCityThatReturnedFewPlacesIsStillLargeAndTheSparseTownIsSparseWhateverItReturned() throws Exception {
        Centre paris = CENTRES.get("paris");
        write(control.resolve("paris-landmarks.json"), feature("a", "Tour Eiffel", paris, 3000, 0, true, "tourism.sights"));
        write(control.resolve("obidos-landmarks.json"), feature("b", "Castelo de Óbidos", CENTRES.get("obidos"), 100, 0, true,
                "tourism.sights"));
        for (int i = 0; i < 20; i++) { // the sparse town returns a FULL answer
            write(work.resolve("full.json"), feature("f" + i, "Place " + i, CENTRES.get("obidos"), i * 10, 0, false, "tourism.sights"));
        }

        var arms = RetrievalExperimentEvaluation.load(control, null, CENTRES);
        String report = RetrievalExperimentEvaluation.report(arms, CENTRES, references, null);

        assertThat(report).contains("paris (LARGE)").contains("obidos (SPARSE)").contains("paris=LARGE").contains("obidos=SPARSE");
        assertThat(ExperimentPlan.OBIDOS.destinationClass()).isEqualTo(ExperimentPlan.DestinationClass.SPARSE);
    }

    @Test
    void anInterruptedExperimentIsEvaluatedFromWhateverWasSavedAndComparesOnlyEquivalentSets() throws Exception {
        Centre paris = CENTRES.get("paris");
        Centre lisbon = CENTRES.get("lisbon");
        write(control.resolve("paris-landmarks.json"), feature("a", "Notre-Dame de Paris", paris, 200, 100, true, "tourism.sights"));
        write(control.resolve("lisbon-landmarks.json"), feature("b", "Praça do Comércio", lisbon, 200, 100, true, "tourism.sights"));
        // Paris has L1..L4 saved, Lisbon only L1: the pooled comparison must cover Paris alone, not mix the two.
        for (String arm : List.of("L1", "L2", "L3", "L4")) {
            write(experiment.resolve("raw").resolve("paris-" + arm + ".json"), feature("a" + arm, "Tour Eiffel", paris, 3000, 0, true,
                    "tourism.sights.tower"));
        }
        write(experiment.resolve("raw").resolve("lisbon-L1.json"), feature("bL1", "Torre de Belém", lisbon, 6000, 0, true,
                "tourism.sights.tower"));

        var arms = RetrievalExperimentEvaluation.load(control, experiment, CENTRES);
        String report = RetrievalExperimentEvaluation.report(arms, CENTRES, references, null);

        assertThat(report).contains("Large destinations having every arm (control, L1, L2, L3, L4): [paris]");
        assertThat(arms.get("lisbon")).containsKey("l1-landmarks").doesNotContainKey("l2-landmarks");
        assertThat(report).contains("PENDING");
    }

    @Test
    void aStoppedRequestsAnomalousAnswerIsNotEvidenceAndAMalformedOneDoesNotCrashTheEvaluation() throws Exception {
        Centre paris = CENTRES.get("paris");
        var steps = ExperimentPlan.phase(1);
        var l1 = steps.get(0);
        var l2 = steps.get(1);
        Files.createDirectories(experiment.resolve("raw"));
        Files.writeString(experiment.resolve("raw").resolve(l1.fileName()), "{\"results\":[]}"); // malformed, then FAILED
        write(experiment.resolve("raw").resolve(l2.fileName()), feature("x", "Tour Eiffel", paris, 3000, 0, true, "tourism.sights"));
        ExperimentLedger ledger = ExperimentLedger.open(experiment, ExperimentPlan.hash(), "digest", "2026-01-01T00:00:00Z");
        ledger.sent(l1.id(), 1, 1);
        ledger.outcome(l1.id(), ExperimentLedger.State.FAILED, 0, 1, 0, 0, "MALFORMED_SHAPE");
        ledger.stop("MALFORMED_SHAPE");

        var arms = RetrievalExperimentEvaluation.load(control, experiment, CENTRES);

        assertThat(arms.getOrDefault("paris", Map.of())).doesNotContainKey("l1-landmarks");
    }

    @Test
    void aSuccessfulReplacementAttemptIsEvidenceAndTheTimedOutOriginalIsNot() throws Exception {
        Centre paris = CENTRES.get("paris");
        var l2 = ExperimentPlan.phase(1).get(1);
        Files.createDirectories(experiment.resolve("raw"));
        write(experiment.resolve("raw").resolve(l2.attemptFileName()), feature("x", "Tour Eiffel", paris, 3000, 0, true, "tourism.sights"));
        ExperimentLedger ledger = ExperimentLedger.open(experiment, ExperimentPlan.hash(), "digest", "2026-01-01T00:00:00Z");
        ledger.sent(l2.id(), 1, 1);
        ledger.outcome(l2.id(), ExperimentLedger.State.FAILED, 0, 1, 0, 0, "TIMEOUT", 30_000);
        ledger.sent(l2.id() + "#2", 1, 1);
        ledger.outcome(l2.id() + "#2", ExperimentLedger.State.OK, 1, 1, 1, 0, "", 812);

        var arms = RetrievalExperimentEvaluation.load(control, experiment, CENTRES);
        String report = RetrievalExperimentEvaluation.report(arms, CENTRES, references, ExperimentLedger.read(experiment));

        assertThat(arms.get("paris")).containsKey("l2-landmarks");
        assertThat(report).contains("| paris-L2 | FAILED | 0 | 0-1 | 30000 | TIMEOUT |", "| paris-L2#2 | OK | 1 | 1-1 | 812 |");
    }

    @Test
    void withNoCityHavingEveryArmNothingIsDecidedAndNoCriterionIsPassedByDefault() throws Exception {
        write(control.resolve("paris-landmarks.json"), feature("a", "Tour Eiffel", CENTRES.get("paris"), 3000, 0, true, "tourism.sights"));

        String report = RetrievalExperimentEvaluation.report(RetrievalExperimentEvaluation.load(control, experiment, CENTRES),
                CENTRES, references, null);

        assertThat(report).contains("none yet").contains("nothing can be decided").doesNotContain("candidate:");
    }

    @Test
    void aCompleteSetCanBeACandidateButTheRelevanceAndMuseumCriteriaStayPendingSoNothingIsAdoptedAutomatically() throws Exception {
        for (String city : List.of("paris", "lisbon", "kyoto")) {
            Centre c = CENTRES.get(city);
            List<String> names = switch (city) {
                case "paris" -> List.of("Tour Eiffel", "Notre-Dame de Paris", "Arc de Triomphe", "Panthéon", "Sainte-Chapelle",
                        "Sacré-Cœur", "Palais Garnier");
                case "lisbon" -> List.of("Torre de Belém", "Mosteiro dos Jerónimos", "Castelo de São Jorge", "Praça do Comércio",
                        "Padrão dos Descobrimentos", "Sé de Lisboa", "Elevador de Santa Justa");
                default -> List.of("清水寺", "伏見稲荷大社", "金閣寺", "二条城", "平安神宮", "銀閣寺", "京都御所");
            };
            for (String variant : List.of("control", "L1", "L2", "L3", "L4")) {
                List<String> features = new ArrayList<>();
                for (int i = 0; i < names.size(); i++) {
                    features.add(feature(city + variant + i, names.get(i), c, 500 + i * 300, 0, true, "tourism.sights.tower"));
                }
                Path file = variant.equals("control") ? control.resolve(city + "-landmarks.json")
                        : experiment.resolve("raw").resolve(city + "-" + variant + ".json");
                write(file, features.toArray(new String[0]));
            }
        }

        var arms = RetrievalExperimentEvaluation.load(control, experiment, CENTRES);
        String report = RetrievalExperimentEvaluation.report(arms, CENTRES, references, null);

        assertThat(report).contains("[paris, lisbon, kyoto]").contains("candidate: pending blind relevance and museum recall");
        assertThat(report).doesNotContain("adopted |"); // the rule never says adopted by itself
        // The cost criterion is judged by the arm's credits: L4 (limit 60) costs 3 here (counted as the plan's worst case).
        assertThat(report).contains("| l4-landmarks |");
    }

    // --- order against distance ---

    @Test
    void theOrderAgainstDistanceCorrelationSeesNearestFirstAndItsOpposite() {
        Centre c = CENTRES.get("paris");
        List<com.tripsync.places.CandidateProvider.FoundPlace> near = new ArrayList<>();
        for (int i = 0; i < 10; i++) {
            near.add(new com.tripsync.places.CandidateProvider.FoundPlace("P" + i, c.latitude(), c.longitude() + i * 0.001, "i" + i,
                    "x", List.of()));
        }
        List<com.tripsync.places.CandidateProvider.FoundPlace> far = new ArrayList<>(near);
        java.util.Collections.reverse(far);

        assertThat(RetrievalExperimentEvaluation.spearman(near, c)).isCloseTo(1.0, org.assertj.core.data.Offset.offset(1e-9));
        assertThat(RetrievalExperimentEvaluation.spearman(far, c)).isCloseTo(-1.0, org.assertj.core.data.Offset.offset(1e-9));
        assertThat(RetrievalExperimentEvaluation.spearman(near.subList(0, 2), c)).isNaN();
    }

    // --- anonymised, randomised sheets ---

    private Map<String, Map<String, Arm>> twoArms() throws Exception {
        Centre paris = CENTRES.get("paris");
        List<String> a = new ArrayList<>();
        List<String> b = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            a.add(feature("a" + i, "Control Place " + i, paris, 200 + i * 100, 0, i % 2 == 0, "tourism.sights"));
            b.add(feature("b" + i, "Targeted Place " + i, paris, 200 + i * 100, 0, true, "tourism.sights.tower"));
        }
        // The four places both arms offered carry one id and appear once on the sheet.
        for (int i = 0; i < 4; i++) {
            b.set(i, a.get(i));
        }
        write(control.resolve("paris-landmarks.json"), a.toArray(new String[0]));
        write(experiment.resolve("raw").resolve("paris-L1.json"), b.toArray(new String[0]));
        return RetrievalExperimentEvaluation.load(control, experiment, CENTRES);
    }

    @Test
    void theSheetNamesNoStrategyIsShuffledDeterministicallyAndListsEachPlaceOnce() throws Exception {
        var arms = twoArms();
        Path one = work.resolve("sheet1");
        Path again = work.resolve("sheet2");
        Path other = work.resolve("sheet3");

        RetrievalExperimentEvaluation.writeRelevanceSheet(arms, CENTRES, one, 7);
        RetrievalExperimentEvaluation.writeRelevanceSheet(arms, CENTRES, again, 7);
        RetrievalExperimentEvaluation.writeRelevanceSheet(arms, CENTRES, other, 8);

        String sheet = Files.readString(one.resolve("relevance-sheet.csv"));
        assertThat(sheet).doesNotContain("control").doesNotContain("l1").doesNotContain("L1").doesNotContain("variant")
                .doesNotContain("#");
        assertThat(sheet).isEqualTo(Files.readString(again.resolve("relevance-sheet.csv")));
        assertThat(sheet).isNotEqualTo(Files.readString(other.resolve("relevance-sheet.csv")));
        List<String> rows = sheet.lines().skip(1).toList();
        assertThat(rows).hasSize(rows.stream().distinct().count() == rows.size() ? rows.size() : -1);
        // 12 control places + 8 places only the other arm offered = 20 distinct rows (the 4 shared ones appear once).
        assertThat(rows).hasSize(20);
        assertThat(rows.get(0)).startsWith("R0001,paris,");
        assertThat(rows).allMatch(r -> r.endsWith(","));
        assertThat(Files.readString(one.resolve("relevance-rubric.md"))).contains("Y (relevant)").contains("N (not relevant)");
    }

    @Test
    void theKeyKeepsWhatTheSheetHidesAndScoringUsesIt() throws Exception {
        var arms = twoArms();
        Path dir = work.resolve("sheet");
        RetrievalExperimentEvaluation.writeRelevanceSheet(arms, CENTRES, dir, 7);
        JsonNode key = JSON.readTree(Files.readString(dir.resolve("relevance-key.json")));
        List<String> lines = new ArrayList<>(Files.readAllLines(dir.resolve("relevance-sheet.csv")));
        List<String> labelled = new ArrayList<>(List.of(lines.get(0)));
        for (String line : lines.subList(1, lines.size())) {
            labelled.add(line + (line.contains("Targeted") ? "N" : "Y")); // every "Targeted" place is irrelevant
        }

        var scores = RetrievalExperimentEvaluation.scoreRelevance(labelled, key, false);

        assertThat(key.get("seed").asInt()).isEqualTo(7);
        assertThat(key.get("items").size()).isEqualTo(20);
        assertThat(scores.get("paris|control")).containsExactly(12, 12);
        assertThat(scores.get("paris|l1")[1]).isEqualTo(12);
        assertThat(scores.get("paris|l1")[0]).isEqualTo(4); // only the 4 shared places are relevant for that arm
    }

    @Test
    void aBlankLabelIsRefusedUnlessTheScoringIsExplicitlyIncomplete() throws Exception {
        var arms = twoArms();
        Path dir = work.resolve("sheet");
        RetrievalExperimentEvaluation.writeRelevanceSheet(arms, CENTRES, dir, 7);
        JsonNode key = JSON.readTree(Files.readString(dir.resolve("relevance-key.json")));
        List<String> lines = Files.readAllLines(dir.resolve("relevance-sheet.csv"));

        assertThatThrownBy(() -> RetrievalExperimentEvaluation.scoreRelevance(lines, key, false)).hasMessageContaining("Unlabelled");
        assertThat(RetrievalExperimentEvaluation.scoreRelevance(lines, key, true)).isEmpty();
    }

    @Test
    void namesWithQuotesCommasAndLineBreaksCannotBreakTheSheet() throws Exception {
        Centre paris = CENTRES.get("paris");
        write(control.resolve("paris-landmarks.json"), feature("q", "Place, with \"quotes\"", paris, 100, 0, true, "tourism.sights"));
        var arms = RetrievalExperimentEvaluation.load(control, null, CENTRES);

        RetrievalExperimentEvaluation.writeRelevanceSheet(arms, CENTRES, work.resolve("s"), 1);

        assertThat(Files.readString(work.resolve("s").resolve("relevance-sheet.csv"))).contains("\"Place, with \"\"quotes\"\"\"");
    }
}
