package com.tripsync.snapshot;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.common.TextRules;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class WikidataClassPolicyTest {

    private static final String FROZEN_REFERENCES_SHA256 = "f24eaef1223a66491d922237abfe8e4744851e2f9fa8ffca2f5d5a1fe4a85d5a";
    private static final Path RESOURCES = Path.of("src/test/resources/candidate-eval");

    private static String query() {
        return WikidataClassPolicy.query(38.7, -9.15, 8000, List.of("pt", "en"), 500);
    }

    @Test
    void theClassesAreGenericWellFormedAndDistinct() {
        Pattern qid = Pattern.compile("Q[1-9][0-9]{0,15}");
        Set<String> seen = new HashSet<>();
        for (var c : java.util.stream.Stream.concat(WikidataClassPolicy.INCLUDED.stream(),
                WikidataClassPolicy.EXCLUDED.stream()).toList()) {
            assertThat(c.qid()).matches(qid);
            assertThat(c.label()).isNotBlank();
            assertThat(seen.add(c.qid())).as("distinct " + c.qid()).isTrue(); // never both included and excluded
        }
        assertThat(WikidataClassPolicy.INCLUDED.stream().map(WikidataClassPolicy.Class::qid))
                .contains(WikidataClassPolicy.MUSEUM);
    }

    @Test
    void theClassIdentifiersAreTheOnesReadOnTheirOfficialPages() {
        // Read on https://www.wikidata.org/wiki/<QID> on 2026-12-09: label as printed there. A QID is never written from
        // memory (Q160742 was once guessed as "Buddhist temple" and is "abbey"; Q93352 is "coast", not an arch).
        var expected = java.util.Map.ofEntries(
                java.util.Map.entry("Q33506", "museum"), java.util.Map.entry("Q570116", "tourist attraction"),
                java.util.Map.entry("Q4989906", "monument"), java.util.Map.entry("Q1081138", "historic site"),
                java.util.Map.entry("Q839954", "archaeological site"), java.util.Map.entry("Q23413", "castle"),
                java.util.Map.entry("Q16560", "palace"), java.util.Map.entry("Q57821", "fortification"),
                java.util.Map.entry("Q24398318", "religious building"), java.util.Map.entry("Q1370598", "structure of worship"),
                java.util.Map.entry("Q16970", "church building"), java.util.Map.entry("Q2977", "cathedral"),
                java.util.Map.entry("Q163687", "basilica"), java.util.Map.entry("Q44613", "monastery"),
                java.util.Map.entry("Q160742", "abbey"), java.util.Map.entry("Q44539", "temple"),
                java.util.Map.entry("Q5393308", "Buddhist temple"), java.util.Map.entry("Q845945", "Shinto shrine"),
                java.util.Map.entry("Q842402", "Hindu temple"), java.util.Map.entry("Q697295", "shrine"),
                java.util.Map.entry("Q32815", "mosque"), java.util.Map.entry("Q34627", "synagogue"),
                java.util.Map.entry("Q174782", "square"), java.util.Map.entry("Q1107656", "garden"),
                java.util.Map.entry("Q12518", "tower"), java.util.Map.entry("Q27686", "hotel"),
                java.util.Map.entry("Q56061", "administrative territorial entity"),
                java.util.Map.entry("Q486972", "human settlement"), java.util.Map.entry("Q15661340", "ancient city"),
                java.util.Map.entry("Q159719", "power station"), java.util.Map.entry("Q55488", "railway station"),
                java.util.Map.entry("Q43501", "zoo"), java.util.Map.entry("Q2281788", "public aquarium"));
        var actual = new java.util.HashMap<String, String>();
        java.util.stream.Stream.concat(WikidataClassPolicy.INCLUDED.stream(), WikidataClassPolicy.EXCLUDED.stream())
                .forEach(c -> actual.put(c.qid(), c.label()));
        assertThat(actual).isEqualTo(expected);
    }

    @Test
    void theQueryAsksForEveryIncludedAndExcludedClassAndNothingElseOfTheKind() {
        String q = query();
        Matcher classes = Pattern.compile("wd:(Q[0-9]+)").matcher(q);
        Set<String> found = new HashSet<>();
        while (classes.find()) {
            found.add(classes.group(1));
        }
        Set<String> expected = new HashSet<>();
        WikidataClassPolicy.INCLUDED.forEach(c -> expected.add(c.qid()));
        WikidataClassPolicy.EXCLUDED.forEach(c -> expected.add(c.qid()));
        assertThat(found).isEqualTo(expected);
        // World Heritage status is a flag, never a way in on its own (it would admit aggregate listings).
        assertThat(q).doesNotContain("wd:Q9259").contains("wdt:P1435 ?designation").contains("FILTER(!?isExcluded)")
                .contains("LIMIT 500").contains("POINT(-9.15 38.7)").contains("xsd:decimal(\"8\")");
        assertThat(q).contains("FILTER(LANG(?l0) = \"pt\")").contains("FILTER(LANG(?l1) = \"en\")");
    }

    @Test
    void theQueryNamesNoLandmarkDestinationOrReferenceEntryOfAnyEvaluationList() throws Exception {
        String q = query().toLowerCase(java.util.Locale.ROOT);
        try (var files = Files.list(RESOURCES)) {
            for (Path file : files.filter(p -> p.toString().endsWith(".json")).toList()) {
                var root = SnapshotFixtures.JSON.readTree(Files.readString(file, StandardCharsets.UTF_8));
                for (var city : root.path("cities").propertyNames()) {
                    assertThat(q).as("city " + city).doesNotContain(city);
                    for (var ref : root.path("cities").path(city)) {
                        assertThat(q).doesNotContain(ref.path("name").asString().toLowerCase(java.util.Locale.ROOT));
                        for (var alias : ref.path("aliases")) {
                            assertThat(q).doesNotContain(alias.asString().toLowerCase(java.util.Locale.ROOT));
                        }
                    }
                }
            }
        }
    }

    @Test
    void theOriginalFrozenReferenceListsAreUnchanged() throws Exception {
        byte[] bytes = Files.readAllBytes(RESOURCES.resolve("references.json"));
        assertThat(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)))
                .isEqualTo(FROZEN_REFERENCES_SHA256);
    }

    @ParameterizedTest
    @ValueSource(strings = {"en\") } # ", "e", "EN", "pt_BR", "en\n", "", "xxxxxxxxxxxxxxxxxxxx", "en\" . ?x"})
    void aLanguageThatIsNotAPlainTagIsRefused(String language) {
        assertThat(WikidataClassPolicy.validLanguage(language)).isFalse();
        assertThatThrownBy(() -> WikidataClassPolicy.query(1, 1, 8000, List.of(language), 500))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void anInvalidNumberOrTooManyLanguagesIsRefusedBeforeAnythingIsBuilt() {
        assertThatThrownBy(() -> WikidataClassPolicy.query(91, 0, 8000, List.of("en"), 500)).isInstanceOf(
                IllegalArgumentException.class);
        assertThatThrownBy(() -> WikidataClassPolicy.query(0, Double.NaN, 8000, List.of("en"), 500)).isInstanceOf(
                IllegalArgumentException.class);
        assertThatThrownBy(() -> WikidataClassPolicy.query(0, 0, 0, List.of("en"), 500)).isInstanceOf(
                IllegalArgumentException.class);
        assertThatThrownBy(() -> WikidataClassPolicy.query(0, 0, 8000, List.of("en"), 0)).isInstanceOf(
                IllegalArgumentException.class);
        assertThatThrownBy(() -> WikidataClassPolicy.query(0, 0, 8000, List.of("aa", "bb", "cc", "dd", "ee", "ff", "gg"), 5))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> WikidataClassPolicy.query(0, 0, 8000, List.of(), 5)).isInstanceOf(
                IllegalArgumentException.class);
        assertThat(TextRules.sanitizeLine("x", 5)).isNotNull();
    }

    @Test
    void theQueryIsDeterministic() {
        assertThat(query()).isEqualTo(query());
        assertThat(WikidataClassPolicy.VERSION).isEqualTo("wd-classes-2");
        assertThat(WikidataClassPolicy.QUERY_VERSION).isEqualTo("wd-sparql-2");
    }
}
