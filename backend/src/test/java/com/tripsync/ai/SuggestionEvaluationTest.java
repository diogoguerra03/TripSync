package com.tripsync.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import com.tripsync.planning.Candidate;
import com.tripsync.planning.CandidateSet;
import com.tripsync.planning.CandidateSet.LandmarkCoverage;
import com.tripsync.planning.SuggestionRules;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** The evaluation harness, offline: a server on 127.0.0.1 and a clock that only moves when the harness pauses. */
class SuggestionEvaluationTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String KEY = "test-dummy-ai-key-000";

    private HttpServer server;
    private final List<String> bodies = new ArrayList<>();

    @TempDir
    Path temp;

    @AfterEach
    void stop() {
        if (server != null) {
            server.stop(0);
        }
    }

    @Test
    void theScenariosAreFrozen() throws IOException {
        assertThat(SuggestionEvaluation.digest()).isEqualTo("edaaebb36463c5ddc252a7d9c6bc9d0fc297404788ca7b0f99704e0f82a8e4cb");
        var plan = SuggestionEvaluation.load();
        assertThat(plan.gate("minAccepted").asInt()).isEqualTo(23);
        assertThat(plan.gate("minGeminiPreferred").asInt()).isEqualTo(4);
        assertThat(plan.gate("maxBaselinePreferred").asInt()).isEqualTo(1);
        assertThat(plan.document().path("humanComparisonOrder").asString()).isEqualTo("A");
        // Version 1 is kept as it was, and version 2 has the same scenarios.
        JsonNode first;
        try (var in = getClass().getResourceAsStream("/ai-eval/suggestion-scenarios.json")) {
            String text = new String(in.readAllBytes(), StandardCharsets.UTF_8).replace("\r", "");
            assertThat(sha256(text)).isEqualTo("29b6215c724c1a50d8532f5896c12241916372fa0584604d5d939302a2e3109d");
            first = JSON.readTree(text);
        }
        assertThat(plan.document().path("scenarios")).isEqualTo(first.path("scenarios"));
        assertThat(plan.scenarios()).hasSize(12);
        assertThat(plan.scenarios()).filteredOn(s -> s.data().equals("wikidata-cc0")).hasSize(6);
        assertThat(plan.scenarios()).extracting(SuggestionEvaluation.Scenario::days).containsOnly(1, 2, 3);
        assertThat(plan.scenarios()).extracting(SuggestionEvaluation.Scenario::pace)
                .contains("relaxed", "balanced", "intensive");
        assertThat(plan.scenarios()).extracting(SuggestionEvaluation.Scenario::coverage)
                .contains(LandmarkCoverage.values());
        for (var scenario : plan.scenarios()) {
            assertThat(scenario.candidates()).extracting(c -> c.path("source").asString())
                    .containsOnly(scenario.data().equals("synthetic") ? "GEOAPIFY" : "WIKIDATA");
            if (scenario.data().equals("synthetic")) { // "GEOAPIFY" here is only the credit slot: the data is made up
                assertThat(scenario.candidates()).allMatch(c -> c.path("id").asString().startsWith("synthetic-"));
            }
        }
    }

    @Test
    void thePairsHoldTheSameCandidatesInAnotherOrderWithReferencesByPosition() throws IOException {
        var plan = SuggestionEvaluation.load();
        for (var scenario : plan.scenarios()) {
            CandidateSet a = SuggestionEvaluation.set(plan, scenario, false);
            CandidateSet b = SuggestionEvaluation.set(plan, scenario, true);
            assertThat(b.candidates()).extracting(Candidate::placeId)
                    .containsExactlyInAnyOrderElementsOf(a.candidates().stream().map(Candidate::placeId).toList())
                    .isNotEqualTo(a.candidates().stream().map(Candidate::placeId).toList());
            assertThat(b.candidates().get(0).ref()).isEqualTo("p1");
            assertThat(SuggestionEvaluation.set(plan, scenario, true)).isEqualTo(b);
        }
    }

    @Test
    void theBaselineIsAValidAnswerWithEveryDayUsedForEveryScenario() throws IOException {
        var plan = SuggestionEvaluation.load();
        for (var scenario : plan.scenarios()) {
            CandidateSet set = SuggestionEvaluation.set(plan, scenario, false);
            int wanted = SuggestionEvaluation.wanted(plan, scenario);
            var result = SuggestionRules.check(SuggestionEvaluation.baseline(set, scenario.days(), wanted), set,
                    scenario.days(), wanted);
            assertThat(result.accepted()).as(scenario.key()).isTrue();
            assertThat(result.suggestions()).hasSize(Math.min(wanted, set.candidates().size()));
            assertThat(SuggestionEvaluation.wellSpread(result.suggestions(), scenario.days(),
                    plan.document().path("perDay").path(scenario.pace()).asInt())).as(scenario.key()).isTrue();
        }
    }

    @Test
    void aDryRunSendsNothingAndEveryRequestFitsTheLimit() throws IOException {
        ObjectNode report = SuggestionEvaluation.execute(config(false, null, URI.create("http://127.0.0.1:1/")));

        assertThat(report.path("requests").size()).isEqualTo(SuggestionEvaluation.MAX_REQUESTS);
        report.path("requests").forEach(r -> assertThat(r.path("requestBytes").asInt()).isBetween(1, 32 * 1024));
        assertThat(temp.resolve("out")).doesNotExist();
    }

    @Test
    void aLiveRunNeedsItsOwnApproval() {
        assertThatThrownBy(() -> SuggestionEvaluation.execute(config(true, "gemini-5-requests",
                URI.create("http://127.0.0.1:1/")))).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aFullRunStaysInsideTheProductionLimitsAndSettlesTheReportedTokens() throws IOException {
        URI endpoint = serve(request -> answer(request, false));

        ObjectNode report = SuggestionEvaluation.execute(config(true, SuggestionEvaluation.APPROVAL_VALUE, endpoint));

        assertThat(report.path("stopReason").asString()).isEqualTo("COMPLETED");
        assertThat(report.path("requestsSent").asInt()).isEqualTo(24);
        assertThat(bodies).hasSize(24).noneMatch(b -> b.contains(KEY));
        report.path("requests").forEach(r -> {
            assertThat(r.path("outcome").asString()).isEqualTo("ACCEPTED");
            assertThat(r.path("usage").path("charged").asInt()).isEqualTo(125);
        });
        JsonNode gates = report.path("metrics").path("gates");
        assertThat(gates.path("accepted").path("pass").asBoolean()).isTrue();
        assertThat(gates.path("unknownOrDuplicateRefs").path("pass").asBoolean()).isTrue();
        // This fake answers by position, so the order gates must catch it.
        assertThat(gates.path("meanPositionExcess").path("pass").asBoolean()).isFalse();
        assertThat(report.path("metrics").path("verdict").asString()).isEqualTo("FAIL");
        Path out = temp.resolve("out");
        assertThat(Files.readString(out.resolve("report.json"))).doesNotContain(KEY);
        List<String> sheet = Files.readAllLines(out.resolve("review.csv"), StandardCharsets.UTF_8);
        assertThat(sheet).hasSize(13);
        assertThat(sheet.get(0)).doesNotContain("gemini", "baseline");

        Path labelled = temp.resolve("labelled.csv");
        Files.write(labelled, sheet.stream().map(l -> l.startsWith("scenario,") ? l : l + "TIE").toList());
        assertThat(SuggestionEvaluation.score(labelled, out.resolve("review-key.json")))
                .startsWith("real scenarios: gemini preferred 0, baseline preferred 0: FAIL\n"
                        + "synthetic (not gated): gemini 0, baseline 0\n");

        // Preferring the model everywhere passes; preferring the baseline everywhere does not.
        JsonNode key = JSON.readTree(Files.readAllBytes(out.resolve("review-key.json")));
        assertThat(label(sheet, key, true, out))
                .startsWith("real scenarios: gemini preferred 6, baseline preferred 0: PASS");
        assertThat(label(sheet, key, false, out))
                .startsWith("real scenarios: gemini preferred 0, baseline preferred 6: FAIL");
        JsonNode data = JSON.readTree(Files.readAllBytes(out.resolve("review-data.json")));
        assertThat(data.size()).isEqualTo(12);
        assertThat(data.toString()).doesNotContainIgnoringCase("gemini").doesNotContainIgnoringCase("baseline");
        assertThatThrownBy(() -> SuggestionEvaluation.score(out.resolve("review.csv"), out.resolve("review-key.json")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private String label(List<String> sheet, JsonNode key, boolean model, Path out) throws IOException {
        Path file = temp.resolve("labelled-" + model + ".csv");
        Files.write(file, sheet.stream().map(line -> {
            if (line.startsWith("scenario,")) {
                return line;
            }
            String which = key.path(line.substring(0, line.indexOf(','))).asString();
            return line + (model ? which : which.equals("X") ? "Y" : "X");
        }).toList(), StandardCharsets.UTF_8);
        return SuggestionEvaluation.score(file, out.resolve("review-key.json"));
    }

    @Test
    void anAnswerTheSchemaRefusesStillSaysWhichRuleItBroke() throws IOException {
        URI endpoint = serve(request ->
                "{\"suggestions\":[{\"ref\":\"p999\",\"day\":1,\"partOfDay\":\"morning\"}]}");

        ObjectNode report = SuggestionEvaluation.execute(config(true, SuggestionEvaluation.APPROVAL_VALUE, endpoint));

        JsonNode row = report.path("requests").get(0);
        assertThat(row.path("outcome").asString()).isEqualTo("REJECTED:INVALID_OUTPUT");
        assertThat(row.path("problem").asString()).isEqualTo("WRONG_COUNT");
        assertThat(report.path("metrics").path("rejections").path("semantic:WRONG_COUNT").asInt()).isEqualTo(24);
        assertThat(report.path("requestsSent").asInt()).isEqualTo(24);
        assertThat(temp.resolve("out").resolve("ledger.json")).exists();
    }

    @Test
    void anIncompleteRunCannotBeScored() throws IOException {
        URI endpoint = serve(request -> null);
        SuggestionEvaluation.execute(config(true, SuggestionEvaluation.APPROVAL_VALUE, endpoint));
        Path out = temp.resolve("out");

        assertThatThrownBy(() -> SuggestionEvaluation.score(out.resolve("review.csv"), out.resolve("review-key.json")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageStartingWith("INCOMPLETE");
    }

    @Test
    void theBaselineUsesNoCoordinatesAndKeepsTheSelectionOrderAcrossDays() throws IOException {
        var plan = SuggestionEvaluation.load();
        var scenario = plan.scenarios().get(0);
        CandidateSet set = SuggestionEvaluation.set(plan, scenario, false);
        var result = SuggestionRules.check(SuggestionEvaluation.baseline(set, 3, 9), set, 3, 9);

        for (int day = 1; day <= 3; day++) {
            int d = day;
            assertThat(result.suggestions()).filteredOn(s -> s.day() == d).extracting(s -> s.place().ref())
                    .containsExactlyInAnyOrder("p" + (3 * d - 2), "p" + (3 * d - 1), "p" + (3 * d));
        }
        assertThat(result.suggestions())
                .noneMatch(s -> s.place().interest() == com.tripsync.planning.Interest.MUSEUMS
                        && s.partOfDay() == SuggestionRules.PartOfDay.EVENING);
    }

    private static String sha256(String text) throws IOException {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IOException(e);
        }
    }

    @Test
    void theModelIsPlanXInHalfOfEachKindAndNotAlwaysTheSameHalf() throws IOException {
        var plan = SuggestionEvaluation.load();
        var seen = new java.util.HashSet<java.util.Map<String, Boolean>>();
        for (int seed = 0; seed < 20; seed++) {
            var sides = SuggestionEvaluation.sides(plan, new java.util.Random(seed * 7919L));
            for (String kind : List.of("wikidata-cc0", "synthetic")) {
                assertThat(plan.scenarios()).filteredOn(s -> s.data().equals(kind) && sides.get(s.key())).hasSize(3);
            }
            seen.add(sides);
        }
        assertThat(seen).hasSizeGreaterThan(10);
    }

    @Test
    void aRefusedAnswerCountsAgainstTheReferencesOnlyWhenTheyAreBad() throws IOException {
        var plan = SuggestionEvaluation.load();
        CandidateSet set = SuggestionEvaluation.set(plan, plan.scenarios().get(0), false);

        assertThat(SuggestionEvaluation.badReferences("{\"suggestions\":[{\"ref\":\"p1\"}]}", set)).isFalse();
        assertThat(SuggestionEvaluation.badReferences("{\"suggestions\":[{\"ref\":\"p999\"}]}", set)).isTrue();
        assertThat(SuggestionEvaluation.badReferences(
                "{\"suggestions\":[{\"ref\":\"p1\"},{\"ref\":\"p1\"}]}", set)).isTrue();
        assertThat(SuggestionEvaluation.badReferences("not json", set)).isTrue();
        assertThat(SuggestionEvaluation.badReferences(null, set)).isTrue();
    }

    @Test
    void aRepeatedReferenceIsRejectedByTheProductionValidator() throws IOException {
        URI endpoint = serve(request -> answer(request, true));

        ObjectNode report = SuggestionEvaluation.execute(config(true, SuggestionEvaluation.APPROVAL_VALUE, endpoint));

        assertThat(report.path("requests").get(0).path("outcome").asString()).isEqualTo("REJECTED:DUPLICATE_REF");
        assertThat(report.path("metrics").path("gates").path("unknownOrDuplicateRefs").path("pass").asBoolean())
                .isFalse();
    }

    @Test
    void itStopsAtTheSecondProviderFailureAndSaysWhatItSaw() throws IOException {
        URI endpoint = serve(request -> null);

        ObjectNode report = SuggestionEvaluation.execute(config(true, SuggestionEvaluation.APPROVAL_VALUE, endpoint));

        assertThat(report.path("requestsSent").asInt()).isEqualTo(2);
        assertThat(bodies).hasSize(2);
        assertThat(report.path("requests").get(0).path("httpStatus").asInt()).isEqualTo(503);
        assertThat(report.path("metrics").path("verdict").asString()).isEqualTo("INCOMPLETE");
    }

    @Test
    void aPartialRunReportsWhatIsMissingAndPassesNoGate() throws IOException {
        var calls = new java.util.concurrent.atomic.AtomicInteger();
        URI endpoint = serve(request -> calls.incrementAndGet() <= 2 ? answer(request, false) : null);

        ObjectNode report = SuggestionEvaluation.execute(config(true, SuggestionEvaluation.APPROVAL_VALUE, endpoint));

        assertThat(report.path("requestsSent").asInt()).isEqualTo(4);
        assertThat(report.path("requests").size()).isEqualTo(SuggestionEvaluation.MAX_REQUESTS);
        assertThat(report.path("requests").valueStream().map(r -> r.path("outcome").asString()))
                .filteredOn("NOT_RUN"::equals).hasSize(20);
        JsonNode metrics = report.path("metrics");
        assertThat(metrics.path("verdict").asString()).isEqualTo("INCOMPLETE");
        assertThat(metrics.path("accepted").asInt()).isEqualTo(2);
        assertThat(metrics.path("providerFailures").asInt()).isEqualTo(2);
        metrics.path("gates").properties().forEach(gate -> {
            assertThat(gate.getValue().path("pass").asBoolean()).as(gate.getKey()).isFalse();
            assertThat(gate.getValue().path("status").asString()).as(gate.getKey()).isEqualTo(
                    java.util.Set.of("accepted", "providerFailures").contains(gate.getKey()) ? "FAIL" : "NOT_MEASURED");
        });
        assertThat(metrics.path("gates").path("instructionObeyed").path("value").isNull()).isTrue();
        Path out = temp.resolve("out");
        assertThat(out.resolve("review.csv")).doesNotExist();
        assertThat(out.resolve("review-data.json")).doesNotExist();
        assertThat(out.resolve("review-key.json")).doesNotExist();
        assertThat(out.resolve("review-status.json")).content().contains("NOT_GENERATED");

        // Reassessing the saved report gives the same metrics and writes only the new file.
        byte[] before = Files.readAllBytes(out.resolve("report.json"));
        ObjectNode again = SuggestionEvaluation.reassess(out.resolve("report.json"), temp.resolve("again.json"));
        assertThat(again.path("metrics").toString()).isEqualTo(JSON.readTree(before).path("metrics").toString());
        assertThat(Files.readAllBytes(out.resolve("report.json"))).isEqualTo(before);
        assertThatThrownBy(() -> SuggestionEvaluation.reassess(out.resolve("report.json"), temp.resolve("again.json")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aSpreadsheetFormulaIsDefused() {
        assertThat(SuggestionEvaluation.csv("=1+\"a\"")).isEqualTo("\"'=1+\"\"a\"\"\"");
    }

    private SuggestionEvaluation.Config config(boolean live, String approval, URI endpoint) {
        AiTestSupport.MutableClock clock = new AiTestSupport.MutableClock();
        return new SuggestionEvaluation.Config(live, KEY, approval, true, temp.resolve("out"), temp.resolve("repo"),
                endpoint, clock, millis -> clock.advance(Duration.ofMillis(millis)));
    }

    /** A local provider; a null answer is a 503. */
    private URI serve(Function<JsonNode, String> answers) throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            bodies.add(body);
            String text = answers.apply(JSON.readTree(body));
            byte[] bytes = (text == null ? "{}" : AiTestSupport.completed(text)).getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(text == null ? 503 : 200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/v1beta/interactions");
    }

    /** The first references of the schema, one day after another; {@code repeat} uses the first one every time. */
    private static String answer(JsonNode request, boolean repeat) {
        JsonNode list = request.path("response_format").path("schema").path("properties").path("suggestions");
        JsonNode item = list.path("items").path("properties");
        int days = item.path("day").path("maximum").asInt();
        ObjectNode answer = JSON.createObjectNode();
        ArrayNode suggestions = answer.putArray("suggestions");
        for (int i = 0; i < list.path("minItems").asInt(); i++) {
            suggestions.addObject().put("ref", item.path("ref").path("enum").get(repeat ? 0 : i).asString())
                    .put("day", i % days + 1).put("partOfDay", "morning");
        }
        return JSON.writeValueAsString(answer);
    }
}
