package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.places.experiment.ExperimentRunner.Centre;
import com.tripsync.planning.WikidataFeasibility.Row;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The offline evaluation of the Wikidata feasibility answers: parsing, the frozen selection rule, the blind sheet. */
class WikidataFeasibilityTest {

    @TempDir
    Path work;

    private static String binding(String qid, String point, Integer links, boolean museum, String en, String local) {
        StringBuilder b = new StringBuilder("{\"item\":{\"value\":\"http://www.wikidata.org/entity/" + qid + "\"},\"loc\":{\"value\":\""
                + point + "\"},\"museum\":{\"value\":\"" + museum + "\"},\"heritage\":{\"value\":\"false\"},\"unesco\":{\"value\":\"false\"}");
        if (links != null) {
            b.append(",\"sitelinks\":{\"value\":\"").append(links).append("\"}");
        }
        if (en != null) {
            b.append(",\"labelEn\":{\"value\":\"").append(en).append("\"}");
        }
        if (local != null) {
            b.append(",\"labelLocal\":{\"value\":\"").append(local).append("\"}");
        }
        return b.append("}").toString();
    }

    private static byte[] answer(String... bindings) {
        return ("{\"results\":{\"bindings\":[" + String.join(",", bindings) + "]}}").getBytes(StandardCharsets.UTF_8);
    }

    @Test
    void rowsAreParsedWithCoordinatesSitelinksFlagsAndLabels() {
        List<Row> rows = WikidataFeasibility.rows(answer(binding("Q243", "Point(2.2945 48.8584)", 193, false, "Eiffel Tower", "Tour Eiffel"),
                binding("Q1", "Point(2.3 48.8)", null, true, null, null)));

        assertThat(rows).hasSize(2);
        assertThat(rows.get(0).lat()).isEqualTo(48.8584);
        assertThat(rows.get(0).lon()).isEqualTo(2.2945);
        assertThat(rows.get(0).sitelinks()).isEqualTo(193);
        assertThat(rows.get(0).name()).isEqualTo("Eiffel Tower");
        assertThat(rows.get(1).sitelinks()).isNull();
        assertThat(rows.get(1).hasRealLabel()).isFalse(); // a QID is never a label
        assertThat(rows.get(1).museum()).isTrue();
    }

    @Test
    void anInvalidQidOrCoordinateIsRefused() {
        assertThatThrownBy(() -> WikidataFeasibility.rows(answer(binding("Q0", "Point(2 48)", 1, false, "x", null))));
        assertThatThrownBy(() -> WikidataFeasibility.rows(answer(binding("Q5", "nonsense", 1, false, "x", null))));
        assertThatThrownBy(() -> WikidataFeasibility.rows(answer(binding("P5", "Point(2 48)", 1, false, "x", null))));
    }

    @Test
    void theFrozenSelectionRuleSplitsMuseumsFromLandmarksOrdersBySitelinksThenQidAndNeverPicksAnUnlabelledItem() {
        List<Row> rows = WikidataFeasibility.rows(answer(
                binding("Q30", "Point(2 48)", 5, false, "Five", null),
                binding("Q10", "Point(2 48)", 9, false, "Nine B", null),
                binding("Q5", "Point(2 48)", 9, false, "Nine A", null),
                binding("Q20", "Point(2 48)", 50, true, "A museum", null),
                binding("Q40", "Point(2 48)", 99, false, null, null),
                binding("Q50", "Point(2 48)", null, false, "No links", null)));

        assertThat(WikidataFeasibility.select(rows, false, 3)).extracting(Row::name).containsExactly("Nine A", "Nine B", "Five");
        assertThat(WikidataFeasibility.select(rows, false, 10)).extracting(Row::name).last().isEqualTo("No links");
        assertThat(WikidataFeasibility.select(rows, true, 10)).extracting(Row::name).containsExactly("A museum");
    }

    @Test
    void aReferenceMatchesOnlyTheCandidatesWhoseFoldedLabelContainsItsAliasAndTheHitsAreListedForManualCheck() throws Exception {
        var refs = CandidateEvaluation.references().get("paris").stream().filter(r -> r.name().startsWith("Notre")).toList();
        var found = WikidataFeasibility.matches(refs, List.of(List.of("Notre-Dame de Paris"), List.of("Église Notre-Dame-des-Victoires"),
                List.of("Eiffel Tower")));

        assertThat(found.values().iterator().next()).containsExactly("Notre-Dame de Paris", "Église Notre-Dame-des-Victoires");
    }

    @Test
    void theBlindSheetNamesNoArmShufflesWithTheSeedAndTheKeyKeepsTheProvenance() throws Exception {
        Path raw = Files.createDirectories(work.resolve("raw"));
        Path control = Files.createDirectories(work.resolve("control"));
        // Fixed, synthetic city centres: the sheet only needs a centre per city to place the answers around, so the test
        // no longer depends on the saved live geocoding answers of one developer machine (it used to be skipped elsewhere).
        Map<String, Centre> centres = Map.of(
                "paris", new Centre(48.8566, 2.3522),
                "lisbon", new Centre(38.7223, -9.1393),
                "kyoto", new Centre(35.0116, 135.7681),
                "obidos", new Centre(39.3603, -9.1571));
        for (String city : List.of("paris", "lisbon", "kyoto", "obidos")) {
            Files.write(raw.resolve("W1-" + city + ".json"), answer(
                    binding("Q1", "Point(" + centres.get(city).longitude() + " " + (centres.get(city).latitude() + 0.01) + ")", 50, false, "Alpha " + city, "Local " + city),
                    binding("Q2", "Point(" + centres.get(city).longitude() + " " + (centres.get(city).latitude() + 0.02) + ")", 40, true, "Museum " + city, null)));
        }

        WikidataFeasibility.writeSheet(centres, raw, control, work.resolve("sheet1"), 7);
        WikidataFeasibility.writeSheet(centres, raw, control, work.resolve("sheet2"), 7);

        String csv = Files.readString(work.resolve("sheet1/relevance-sheet.csv"));
        assertThat(csv).isEqualTo(Files.readString(work.resolve("sheet2/relevance-sheet.csv"))); // same seed, same sheet
        assertThat(csv).doesNotContain("wikidata").doesNotContain("geoapify").doesNotContain("Q1").doesNotContain("#");
        assertThat(csv).contains("Local paris").doesNotContain("Alpha paris"); // the local label, as Geoapify names are
        String key = Files.readString(work.resolve("sheet1/relevance-key.json"));
        assertThat(key).contains("wikidata#1:Q1").contains("\"seed\" : 7");
        assertThat(csv.lines().count()).isEqualTo(1 + 8);
    }
}
