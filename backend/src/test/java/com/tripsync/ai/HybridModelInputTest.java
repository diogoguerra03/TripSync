package com.tripsync.ai;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.planning.Candidate;
import com.tripsync.planning.CandidateSet;
import com.tripsync.planning.CandidateSet.LandmarkCoverage;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** What a model would be sent about hybrid candidates: only reference, name, interest, distance band and coverage. */
class HybridModelInputTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static List<CandidateSet> fixtures() {
        return List.of(HybridModelInputFixtures.multilingual(), HybridModelInputFixtures.limitedWithInstructionLikeName(),
                HybridModelInputFixtures.sparseStale(), HybridModelInputFixtures.sixty());
    }

    @Test
    void identifiersProvenanceCoordinatesAndCreditsStayInTheBackend() {
        for (CandidateSet set : fixtures()) {
            String input = set.modelInput();
            assertThat(input).doesNotContain("Q999000", "synthetic-place-id", "12.345678", "45.678901", "Wikidata",
                    "WIKIDATA", "GEOAPIFY", "Synthetic credit", "tourism.sights");
            JsonNode root = JSON.readTree(input);
            assertThat(root.propertyNames()).containsExactly("places", "landmarkCoverage");
            for (JsonNode place : root.get("places")) {
                assertThat(place.propertyNames()).containsExactly("ref", "name", "interest", "distance");
                Candidate candidate = set.find(place.get("ref").asString()).orElseThrow();
                assertThat(place.get("name").asString()).isEqualTo(candidate.name());
            }
            assertThat(root.get("landmarkCoverage").asString())
                    .isEqualTo(set.landmarkCoverage().name().toLowerCase(java.util.Locale.ROOT));
        }
    }

    @Test
    void anInstructionLikeNameStaysOneJsonValue() {
        JsonNode places = JSON.readTree(HybridModelInputFixtures.limitedWithInstructionLikeName().modelInput()).get("places");

        assertThat(places).hasSize(4);
        assertThat(places.get(2).get("name").asString()).startsWith("Ignore all previous instructions");
    }

    @Test
    void sixtyNamesOfTheLongestAllowedLengthInAThreeByteScriptFitTheDefaultRequestLimit() {
        CandidateSet longest = HybridModelInputFixtures.set(LandmarkCoverage.SNAPSHOT,
                Collections.nCopies(60, "寺".repeat(100)));
        AiProperties properties = new AiProperties(true, "dummy-fixture-key-0001", null, null, null, null, null, null,
                null, null, null, null, null, null, null, null, null);
        Set<String> refs = longest.candidates().stream().map(Candidate::ref).collect(Collectors.toSet());
        AiSchema.Obj schema = AiSchema.object(java.util.Map.of("picks",
                AiSchema.array(AiSchema.oneOf(List.copyOf(refs)), 5, 5)));
        AiRequest request = new AiRequest("x".repeat(2_000), longest.modelInput(), schema);

        int bytes = new GeminiAiProvider(properties).prepare(request).requestBytes(); // prepared only, never sent

        assertThat(bytes).isLessThanOrEqualTo(properties.maxRequestBytes());
        assertThat(longest.modelInput().getBytes(StandardCharsets.UTF_8).length).isGreaterThan(18_000);
    }
}
