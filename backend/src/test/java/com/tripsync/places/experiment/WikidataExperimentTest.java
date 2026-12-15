package com.tripsync.places.experiment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.places.experiment.ExperimentRunner.Centre;
import com.tripsync.places.experiment.WikidataExperiment.Reply;
import com.tripsync.places.experiment.WikidataExperiment.Step;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The Wikidata feasibility runner with a FAKE network: nothing leaves the test, no real contact string is used. */
class WikidataExperimentTest {

    private static final String CONTACT = "tester@example.invalid";
    private static final String APPROVAL = WikidataExperiment.APPROVAL_VALUE;

    @TempDir
    Path work;
    private Path centres;
    private Path out;
    private final List<String> agents = new ArrayList<>();
    private final List<URI> uris = new ArrayList<>();
    private final List<Long> sleeps = new ArrayList<>();
    private long clock;

    @BeforeEach
    void setUp() throws IOException {
        centres = Files.createDirectories(work.resolve("saved"));
        Map<String, double[]> at = Map.of("paris", new double[] {48.8534, 2.3488}, "lisbon", new double[] {38.7077, -9.1365},
                "kyoto", new double[] {35.0116, 135.7681}, "obidos", new double[] {39.3616, -9.1572});
        Map<String, String> country = Map.of("paris", "fr", "lisbon", "pt", "kyoto", "jp", "obidos", "pt");
        for (var e : at.entrySet()) {
            String name = e.getKey().substring(0, 1).toUpperCase() + e.getKey().substring(1);
            Files.writeString(centres.resolve(e.getKey() + "-geocoding.json"), "{\"results\":[{\"name\":\"" + name + "\",\"city\":\""
                    + name + "\",\"country_code\":\"" + country.get(e.getKey()) + "\",\"result_type\":\"city\",\"lat\":"
                    + e.getValue()[0] + ",\"lon\":" + e.getValue()[1] + ",\"rank\":{\"confidence\":1}}]}");
        }
        out = work.resolve("out");
    }

    private WikidataExperiment.Fetch fake(java.util.function.IntFunction<Reply> reply) {
        return (uri, accept, agent) -> {
            int call = uris.size();
            uris.add(uri);
            agents.add(agent);
            Reply r = reply.apply(call);
            if (r == null) {
                throw new IOException("TIMEOUT");
            }
            return r;
        };
    }

    private static Reply wdqs(int rows) {
        StringBuilder b = new StringBuilder("{\"results\":{\"bindings\":[");
        for (int i = 0; i < rows; i++) {
            b.append(i > 0 ? "," : "").append("{\"item\":{\"value\":\"http://www.wikidata.org/entity/Q").append(100 + i)
                    .append("\"},\"loc\":{\"value\":\"Point(2.35 48.85)\"}}");
        }
        return new Reply(200, "application/sparql-results+json", null, b.append("]}}").toString().getBytes(StandardCharsets.UTF_8));
    }

    private static Reply geosearch(int rows) {
        StringBuilder b = new StringBuilder("{\"query\":{\"geosearch\":[");
        for (int i = 0; i < rows; i++) {
            b.append(i > 0 ? "," : "").append("{\"pageid\":").append(i + 1).append(",\"title\":\"T").append(i).append("\"}");
        }
        return new Reply(200, "application/json; charset=utf-8", null, b.append("]}}").toString().getBytes(StandardCharsets.UTF_8));
    }

    private WikidataExperiment.Result run(String group, WikidataExperiment.Fetch fetch) throws Exception {
        return WikidataExperiment.run(group, out, centres, APPROVAL, CONTACT, fetch, sleeps::add, 5_500, () -> clock += 250_000_000L);
    }

    @Test
    void theMatrixIsEightGenericRequestsAndNoReferenceLandmarkIsInAnyQuery() throws Exception {
        List<Step> steps = WikidataExperiment.steps(ExperimentRunner.loadCentres(centres));

        assertThat(steps).hasSize(8).extracting(Step::id).containsExactly("W1-paris", "W1-lisbon", "W1-kyoto", "W1-obidos",
                "W2-paris", "W2-lisbon", "W2-kyoto", "W2-obidos");
        assertThat(WikidataExperiment.MAX_REQUESTS).isEqualTo(20);
        String all = steps.stream().map(s -> java.net.URLDecoder.decode(s.uri().toString(), StandardCharsets.UTF_8))
                .reduce("", String::concat).toLowerCase();
        for (String landmark : List.of("eiffel", "louvre", "notre", "belem", "belém", "kiyomizu", "fushimi", "orsay", "garnier",
                "jerónimos", "pantheon", "castelo", "sacré")) {
            assertThat(all).doesNotContain(landmark);
        }
        assertThat(WikidataExperiment.hash(ExperimentRunner.loadCentres(centres))).hasSize(64)
                .isEqualTo(WikidataExperiment.hash(ExperimentRunner.loadCentres(centres)));
    }

    @Test
    void theQueryIsTheDocumentedV2GeospatialRewriteOverTheFrozenGenericClasses() throws Exception {
        Centre paris = ExperimentRunner.loadCentres(centres).get("paris");
        String q = WikidataExperiment.query(ExperimentPlan.PARIS, paris);

        assertThat(q).contains("geof:distance(?centre, ?loc)", "\"POINT(2.3488 48.8534)\"^^geo:wktLiteral",
                "FILTER(?dist <= xsd:decimal(\"8.0\"))", "wd:Q33506 wd:Q570116 wd:Q4989906 wd:Q23413 wd:Q16970 wd:Q839954",
                "ORDER BY DESC(?sitelinks) ?item", "LIMIT 300", "LANG(?labelLocal) = \"fr\"");
        assertThat(q).doesNotContain("wikibase:around").doesNotContain("wikibase:box");
        assertThat(WikidataExperiment.wdqsUri(q).getHost()).isEqualTo("query-next.wikidata.org");
        assertThat(WikidataExperiment.WDQS).startsWith("https://");
    }

    @Test
    void withoutApprovalOrContactNothingIsSentAndNothingIsWritten() {
        for (String approval : new String[] {null, "", "yes"}) {
            assertThatThrownBy(() -> WikidataExperiment.run("W1", out, centres, approval, CONTACT, fake(n -> wdqs(3)), sleeps::add,
                    5_500, () -> 0)).hasMessageStartingWith("REFUSED");
        }
        assertThatThrownBy(() -> WikidataExperiment.run("W1", out, centres, APPROVAL, null, fake(n -> wdqs(3)), sleeps::add, 5_500,
                () -> 0)).hasMessageStartingWith("REFUSED");
        assertThatThrownBy(() -> WikidataExperiment.run("W1", out, centres, APPROVAL, "bad contact with spaces", fake(n -> wdqs(3)),
                sleeps::add, 5_500, () -> 0)).hasMessageStartingWith("REFUSED");
        assertThatThrownBy(() -> WikidataExperiment.run("W1", out, centres, APPROVAL, CONTACT, fake(n -> wdqs(3)), sleeps::add,
                4_999, () -> 0)).hasMessageContaining("5 seconds");
        assertThat(uris).isEmpty();
        assertThat(out).doesNotExist();
    }

    @Test
    void requestsGoOneAtATimeAtLeastFiveSecondsApartWithTheInformativeAgentAndNoRetry() throws Exception {
        WikidataExperiment.Result result = run("W1", fake(n -> wdqs(5)));

        assertThat(result.requests()).isEqualTo(4);
        assertThat(result.stopReason()).isNull();
        assertThat(sleeps).containsExactly(5_500L, 5_500L, 5_500L); // between requests only, never before the first
        assertThat(agents).hasSize(4).allMatch(a -> a.equals("TripSyncFeasibility/0.1 (" + CONTACT + ")"));
        assertThat(uris).extracting(URI::getHost).containsOnly("query-next.wikidata.org");
    }

    @Test
    void theContactStringIsWrittenNowhereOnDisk() throws Exception {
        run("W1", fake(n -> wdqs(5)));

        try (Stream<Path> files = Files.walk(out)) {
            for (Path file : files.filter(Files::isRegularFile).toList()) {
                assertThat(Files.readString(file, StandardCharsets.ISO_8859_1)).doesNotContain(CONTACT);
            }
        }
    }

    @Test
    void aTimeoutStopsForGoodWithNoRetryAndNoContinuation() throws Exception {
        WikidataExperiment.Result result = run("W1", fake(n -> n == 1 ? null : wdqs(5)));

        assertThat(result.stopReason()).isEqualTo("TIMEOUT");
        assertThat(uris).hasSize(2);
        int sent = uris.size();
        assertThatThrownBy(() -> run("W1", fake(n -> wdqs(5)))).hasMessageContaining("never continued");
        assertThatThrownBy(() -> run("W2", fake(n -> geosearch(5)))).hasMessageContaining("never continued");
        assertThat(uris).hasSize(sent);
    }

    @Test
    void everyAnomalyIsAStopCondition() throws Exception {
        Reply[] anomalies = {new Reply(429, "application/json", "30", new byte[0]), new Reply(500, "text/html", null, new byte[0]),
                new Reply(200, "text/html", null, "<html>".getBytes(StandardCharsets.UTF_8)),
                new Reply(200, "application/json", null, "not json".getBytes(StandardCharsets.UTF_8)),
                new Reply(200, "application/json", null, "{\"x\":1}".getBytes(StandardCharsets.UTF_8)),
                new Reply(200, "application/json", null, ("{\"results\":{\"bindings\":[{\"item\":{\"value\":\"http://x/entity/Q1\"},"
                        + "\"loc\":{\"value\":\"Point(1 2)\"}}]}}").getBytes(StandardCharsets.UTF_8)),
                new Reply(200, "application/sparql-results+json", null, "{\"results\":{\"bindings\":[]}}".getBytes(StandardCharsets.UTF_8)),
                wdqsRows(301)};
        for (int i = 0; i < anomalies.length; i++) {
            Reply anomaly = anomalies[i];
            out = work.resolve("out" + i);
            uris.clear();
            WikidataExperiment.Result result = run("W1", fake(n -> anomaly));
            assertThat(result.stopReason()).as("anomaly " + i).isNotNull();
            assertThat(uris).as("anomaly " + i).hasSize(1);
        }
    }

    private static Reply wdqsRows(int rows) {
        return wdqs(rows);
    }

    @Test
    void aStepIsNeverRunTwiceAndTheCeilingOfTwentyIsEnforced() throws Exception {
        run("W1", fake(n -> wdqs(5)));
        int sent = uris.size();

        assertThatThrownBy(() -> run("W1", fake(n -> wdqs(5)))).hasMessageContaining("already attempted");
        assertThat(uris).hasSize(sent);
        run("W2", fake(n -> geosearch(5)));
        assertThat(uris).hasSize(8);
        assertThat(Files.readString(out.resolve("ledger.json"))).contains("\"maxRequests\" : 20");
    }

    @Test
    void anInterruptedRunIsRefusedAndALockBlocksAConcurrentRun() throws Exception {
        run("W1", fake(n -> wdqs(5)));
        Files.createFile(out.resolve("run.lock"));

        assertThatThrownBy(() -> run("W2", fake(n -> geosearch(5)))).hasMessageContaining("another run");
        Files.delete(out.resolve("run.lock"));
        String ledger = Files.readString(out.resolve("ledger.json")).replace("\"state\" : \"OK\"", "\"state\" : \"SENT\"");
        Files.writeString(out.resolve("ledger.json"), ledger);
        assertThatThrownBy(() -> run("W2", fake(n -> geosearch(5)))).hasMessageContaining("interrupted");
    }

    @Test
    void theLedgerIsWrittenBeforeTheRequestIsSent() throws Exception {
        List<String> seen = new ArrayList<>();
        run("W1", (uri, accept, agent) -> {
            seen.add(Files.readString(out.resolve("ledger.json")));
            return wdqs(5);
        });

        assertThat(seen.get(0)).contains("\"state\" : \"SENT\"").contains("W1-paris");
    }

    @Test
    void theRealClientRefusesAnyHostOtherThanTheThreePublicWikimediaOnes() {
        WikidataExperiment.Fetch real = WikidataExperiment.http(java.time.Duration.ofSeconds(1));

        assertThatThrownBy(() -> real.get(URI.create("https://example.com/x"), "application/json", "ua")).hasMessage("HOST_NOT_ALLOWED");
        assertThatThrownBy(() -> real.get(URI.create("http://query-next.wikidata.org/sparql"), "application/json", "ua"))
                .hasMessage("HOST_NOT_ALLOWED");
    }

    @Test
    void anEmptyAnswerIsFineOnlyForTheSparseDestination() {
        Reply empty = new Reply(200, "application/json", null, "{\"query\":{\"geosearch\":[]}}".getBytes(StandardCharsets.UTF_8));

        assertThat(WikidataExperiment.check(new Step("W2-obidos", "W2", "obidos", URI.create("https://en.wikipedia.org/"), "x"), empty)
                .stop()).isNull();
        assertThat(WikidataExperiment.check(new Step("W2-paris", "W2", "paris", URI.create("https://en.wikipedia.org/"), "x"), empty)
                .stop()).isEqualTo("EMPTY_ANSWER");
    }
}
