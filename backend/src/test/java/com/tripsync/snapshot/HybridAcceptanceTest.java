package com.tripsync.snapshot;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.itinerary.PlaceSource;
import com.tripsync.planning.Candidate;
import com.tripsync.planning.Interest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.node.ObjectNode;

/** The acceptance tooling on synthetic answers: it can be trusted before the live run, and it cannot pass an empty run. */
class HybridAcceptanceTest {

    private static final Path RESOURCES = Path.of("src/test/resources/candidate-eval");
    private static final String HELDOUT_SHA256 = "eb30c2db7181213ab249e81a587d2e033daa618a28443eec2818baf0378c0033";

    private static HybridAcceptance.Plan plan() throws Exception {
        return HybridAcceptance.load(RESOURCES.resolve("heldout-references.json"), RESOURCES.resolve("references.json"));
    }

    @Test
    void theHeldOutSetIsFrozenAndShapedAsDocumented() throws Exception {
        byte[] bytes = Files.readAllBytes(RESOURCES.resolve("heldout-references.json"));
        assertThat(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))).isEqualTo(HELDOUT_SHA256);

        var plan = plan();
        // Six new destinations plus the four frozen ones whose Wikidata answers were never examined.
        assertThat(plan.heldOut()).extracting(HybridAcceptance.Destination::key).containsExactly("istanbul", "bangkok",
                "mexico-city", "marrakesh", "prague", "seoul", "madrid", "rome", "porto", "reykjavik");
        assertThat(plan.regression()).extracting(HybridAcceptance.Destination::key).containsExactlyInAnyOrder("paris",
                "lisbon", "kyoto", "obidos");
        for (String key : List.of("bangkok", "istanbul", "marrakesh", "mexico-city", "prague", "seoul")) {
            var refs = plan.references().get(key);
            assertThat(refs.stream().filter(r -> r.interest() == Interest.LANDMARKS)).hasSize(8);
            assertThat(refs.stream().filter(r -> r.interest() == Interest.MUSEUMS)).hasSize(2);
        }
        assertThat(plan.heldOut()).allSatisfy(d -> {
            assertThat(Math.abs(d.latitude())).isLessThanOrEqualTo(90);
            assertThat(Math.abs(d.longitude())).isLessThanOrEqualTo(180);
            assertThat(d.languages()).isNotEmpty().allMatch(WikidataClassPolicy::validLanguage);
            assertThat(plan.references()).containsKey(d.key());
        });
    }

    @Test
    void thePlanIsOneRequestPerDestinationWithinTheAgreedBudgetAndContainsNoContact() throws Exception {
        var plan = plan();
        String script = HybridAcceptance.commands(plan, "backend.jar", "/tmp/raw");
        String hashes = HybridAcceptance.queryHashes(plan);

        assertThat(script.lines().filter(l -> l.startsWith("java ")).count()).isEqualTo(14);
        assertThat(script.lines().filter(l -> l.equals("sleep 6")).count()).isEqualTo(14);
        assertThat(script).contains("--dry-run").contains("--force").contains("WIKIDATA_USER_AGENT:?").doesNotContain("@")
                .doesNotContain("gmail");
        assertThat(hashes).contains("requests=14").contains("policy=wd-classes-2").containsPattern("[0-9a-f]{64}  istanbul");
    }

    /** A synthetic answer for one destination: the given labelled places near its centre, plus museums and filler. */
    private static byte[] answerFor(HybridAcceptance.Destination d, List<String> landmarks, List<String> museums) {
        List<ObjectNode> rows = new ArrayList<>();
        int n = 0;
        for (String name : landmarks) {
            n++;
            rows.add(SnapshotFixtures.row("http://www.wikidata.org/entity/Q" + (5000 + n), "Point("
                    + (d.longitude() + n * 0.003) + " " + (d.latitude() + n * 0.002) + ")", 100 - n, false, false, false, name,
                    name));
        }
        for (String name : museums) {
            n++;
            rows.add(SnapshotFixtures.row("http://www.wikidata.org/entity/Q" + (5000 + n), "Point("
                    + (d.longitude() + n * 0.003) + " " + (d.latitude() - n * 0.002) + ")", 50 - n, true, false, false, name,
                    name));
        }
        for (int i = 0; i < 12; i++) {
            n++;
            rows.add(SnapshotFixtures.row("http://www.wikidata.org/entity/Q" + (5000 + n), "Point("
                    + (d.longitude() + i * 0.004) + " " + (d.latitude() + i * 0.003) + ")", 3, false, false, false,
                    "Filler " + i, "Filler " + i));
        }
        return SnapshotFixtures.answer(rows);
    }

    private static void writeAnswers(Path raw, HybridAcceptance.Plan plan, boolean complete) throws Exception {
        for (var d : plan.heldOut()) {
            List<String> landmarks = new ArrayList<>();
            List<String> museums = new ArrayList<>();
            int i = 0;
            for (var ref : plan.references().get(d.key())) {
                // Half of the references are present in the answer (their first alias), the others are not.
                if (!complete && i++ % 2 == 1) {
                    continue;
                }
                (ref.interest() == Interest.MUSEUMS ? museums : landmarks).add(ref.aliases().get(0));
            }
            Files.write(raw.resolve(d.file()), answerFor(d, landmarks, museums));
        }
    }

    @Test
    void anEmptyRunIsIncompleteAndNeverPasses(@TempDir Path raw) throws Exception {
        String report = HybridAcceptance.report(plan(), raw);

        assertThat(report).contains("NOT RUN").contains("INCOMPLETE").doesNotContain("| PASS |");
    }

    @Test
    void aCompleteRunOfSyntheticAnswersIsMeasuredByTheProductionParserAndSelection(@TempDir Path raw) throws Exception {
        var plan = plan();
        writeAnswers(raw, plan, true);

        String report = HybridAcceptance.report(plan, raw);

        assertThat(report).contains("Landmark recall, final set (>= 60%) | ").contains("100.0% | PASS")
                .contains("Invented places (0) | 0 | PASS").contains("Duplicate final candidates (0) | 0 | PASS");
        var result = HybridAcceptance.evaluate(plan.heldOut().get(0), raw, plan.references().get("istanbul"));
        assertThat(result.finalSet()).isNotEmpty().allSatisfy(c -> assertThat(c.wikidataId()).startsWith("Q"));
        assertThat(result.invented()).isZero();
        assertThat(result.invalid()).isZero();
    }

    @Test
    void aRunThatFindsHalfTheReferencesFailsTheGateAndListsTheMisses(@TempDir Path raw) throws Exception {
        var plan = plan();
        writeAnswers(raw, plan, false);

        String report = HybridAcceptance.report(plan, raw);

        assertThat(report).contains("FAIL").contains("not in the snapshot");
        assertThat(report).doesNotContain("100.0% | PASS");
    }

    @Test
    void aRefusedAnswerMakesTheRunIncompleteNotPassed(@TempDir Path raw) throws Exception {
        var plan = plan();
        writeAnswers(raw, plan, true);
        Files.writeString(raw.resolve(plan.heldOut().get(0).file()), "not json");

        String report = HybridAcceptance.report(plan, raw);

        assertThat(report).contains("MALFORMED").contains("INCOMPLETE");
    }

    @Test
    void anAnswerWhosePlacesAreFarFromTheDestinationIsRefusedAsTheSnapshotCommandRefusesIt(@TempDir Path raw)
            throws Exception {
        var plan = plan();
        var first = plan.heldOut().get(0);
        Files.write(raw.resolve(first.file()), Files.readAllBytes(farAnswer(raw, plan.heldOut().get(1))));

        var result = HybridAcceptance.evaluate(first, raw, plan.references().get(first.key()));

        assertThat(result.refusal()).contains("PLACES_OUTSIDE_RADIUS");
    }

    private static Path farAnswer(Path directory, HybridAcceptance.Destination elsewhere) throws Exception {
        return Files.write(directory.resolve("far.json"), answerFor(elsewhere, List.of("alpha place"), List.of()));
    }

    @Test
    void anInventedCandidateIsCountedWhenItsQidIsNotInTheAnswer() throws Exception {
        var d = plan().heldOut().get(0);
        byte[] raw = answerFor(d, List.of("alpha place"), List.of());
        var parsed = WikidataSnapshotParser.parse(raw, d.askedLanguages());
        var candidate = new Candidate("p1", "Made Up", d.latitude(), d.longitude(), "Q999999", "Wikidata (CC0 1.0)",
                Interest.LANDMARKS, "tourism.sights", 0, 1, PlaceSource.WIKIDATA, "Q999999", Map.of("en", "Made Up"), 1);

        assertThat(HybridAcceptance.invented(List.of(candidate), Set.of(parsed.places().get(0).qid()), raw)).isEqualTo(1);
        assertThat(HybridAcceptance.invalid(List.of(candidate))).isZero();
        assertThat(HybridAcceptance.duplicates(List.of(candidate, candidate))).isEqualTo(1);
    }

    @Test
    void theRelevanceSheetIsAnonymousRandomisedAndScoredFromTheLabelsAlone(@TempDir Path raw) throws Exception {
        var plan = plan();
        writeAnswers(raw, plan, true);
        Path dir = raw.resolve("sheet");

        HybridAcceptance.writeSheet(plan, raw, dir, 7);
        List<String> lines = Files.readAllLines(dir.resolve("relevance-sheet.csv"));

        assertThat(lines.get(0)).isEqualTo("id,city,name,label");
        assertThat(lines.size()).isGreaterThan(30);
        assertThat(lines.get(1)).matches("R0001,[a-z-]+,.*,");
        assertThat(String.join("\n", lines)).doesNotContain("wikidata").doesNotContain("Q50");
        assertThat(Files.readString(dir.resolve("relevance-key.json"))).contains("\"R0001\":\"Q");

        List<String> labelled = new ArrayList<>();
        labelled.add(lines.get(0));
        for (int i = 1; i < lines.size(); i++) {
            labelled.add(lines.get(i) + (i % 5 == 0 ? "N" : "Y"));
        }
        var score = HybridAcceptance.scoreRelevance(labelled);
        int yes = score.values().stream().mapToInt(p -> p[0]).sum();
        int total = score.values().stream().mapToInt(p -> p[1]).sum();
        assertThat(total).isEqualTo(lines.size() - 1);
        assertThat((double) yes / total).isBetween(0.75, 0.85);

        String key = Files.readString(dir.resolve("relevance-key.json"));
        Set<String> cities = plan.heldOut().stream().map(HybridAcceptance.Destination::key)
                .collect(java.util.stream.Collectors.toSet());
        HybridAcceptance.checkComplete(labelled, key, cities);
        List<String> shortened = labelled.subList(0, labelled.size() - 1);
        assertThatThrownBy(() -> HybridAcceptance.checkComplete(shortened, key, cities)).hasMessageContaining("INCOMPLETE");
        List<String> repeated = new ArrayList<>(labelled);
        repeated.add(labelled.get(1));
        assertThatThrownBy(() -> HybridAcceptance.checkComplete(repeated, key, cities)).hasMessageContaining("INCOMPLETE");
        Set<String> more = new java.util.HashSet<>(cities);
        more.add("atlantis");
        assertThatThrownBy(() -> HybridAcceptance.checkComplete(labelled, key, more)).hasMessageContaining("INCOMPLETE");

        labelled.set(3, lines.get(3)); // a blank label
        assertThatThrownBy(() -> HybridAcceptance.scoreRelevance(labelled)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aPlaceNameThatASpreadsheetWouldRunIsNeutralisedInTheSheet() {
        assertThat(HybridAcceptance.quote("=1+2")).isEqualTo("\"'=1+2\"");
        assertThat(HybridAcceptance.quote("+SUM(A1)")).startsWith("\"'+");
        assertThat(HybridAcceptance.quote("-2")).startsWith("\"'-");
        assertThat(HybridAcceptance.quote("@cmd")).startsWith("\"'@");
        assertThat(HybridAcceptance.quote("\uFF1D1")).startsWith("\"'");
        assertThat(HybridAcceptance.quote("Praça \"Nova\"")).isEqualTo("\"Praça \"\"Nova\"\"\"");
        assertThat(HybridAcceptance.quote("")).isEqualTo("\"\"");
    }
}
