package com.tripsync.places.experiment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.places.experiment.ExperimentLedger.Entry;
import com.tripsync.places.experiment.ExperimentLedger.State;
import com.tripsync.places.experiment.ExperimentPlan.Step;
import com.tripsync.places.experiment.ExperimentRunner.Config;
import com.tripsync.places.experiment.ExperimentRunner.Result;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.IntFunction;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The safeguards of the experiment runner, with a FAKE transport: no network, no real key, nothing leaves the test.
 * Every stop condition, the credit accounting, the phase boundaries, the protection against running anything twice and
 * the authorisation checks are exercised here.
 */
class ExperimentRunnerTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String KEY = "test-key-not-a-real-credential-0123456789";
    private static final Map<String, double[]> CENTRES = Map.of("paris", new double[] {48.8534, 2.3488, 0},
            "lisbon", new double[] {38.7077, -9.1365, 0}, "kyoto", new double[] {35.0116, 135.7681, 0},
            "obidos", new double[] {39.3616, -9.1572, 0});
    private static final Map<String, String> COUNTRY = Map.of("paris", "fr", "lisbon", "pt", "kyoto", "jp", "obidos", "pt");

    @TempDir
    Path work;
    private Path centres;
    private Path out;
    private FakeClock clock;
    private FakeTransport transport;
    private final List<Long> sleeps = new ArrayList<>();

    /** A clock the sleeper advances, so that pacing can be checked without waiting. */
    static final class FakeClock extends Clock {
        Instant now = Instant.parse("2026-12-10T10:00:00Z");

        @Override
        public java.time.ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    /** Answers like the provider would, or misbehaves on a chosen call. Records every request it receives. */
    final class FakeTransport implements ExperimentTransport {
        final List<byte[]> bodies = new ArrayList<>();
        final List<URI> uris = new ArrayList<>();
        final List<Instant> times = new ArrayList<>();
        IntFunction<String> mode = n -> "OK";

        @Override
        public byte[] post(URI uri, byte[] body, String apiKey) throws TransportException {
            int call = bodies.size();
            bodies.add(body);
            uris.add(uri);
            times.add(clock.now);
            String how = mode.apply(call);
            switch (how) {
                case "FAIL" -> throw new TransportException("SERVER_ERROR");
                case "TIMEOUT" -> throw new TransportException("TIMEOUT");
                case "THROW" -> throw new IllegalStateException("simulated crash");
                case "BADJSON" -> {
                    return "not json".getBytes(StandardCharsets.UTF_8);
                }
                case "SHAPE" -> {
                    return "{\"results\":[]}".getBytes(StandardCharsets.UTF_8);
                }
                case "ECHOKEY" -> {
                    return ("{\"features\":[],\"echo\":\"" + apiKey + "\"}").getBytes(StandardCharsets.UTF_8);
                }
                default -> {
                    return answer(body, how);
                }
            }
        }
    }

    private static byte[] answer(byte[] body, String how) {
        JsonNode request = JSON.readTree(new String(body, StandardCharsets.UTF_8));
        int limit = request.get("limit").asInt();
        JsonNode filter = request.get("filter");
        double lat;
        double lon;
        double[] box = null;
        if (filter.get("type").asString().equals("circle")) {
            lat = filter.get("lat").asDouble();
            lon = filter.get("lon").asDouble();
        } else {
            box = new double[] {filter.get("lon1").asDouble(), filter.get("lat1").asDouble(), filter.get("lon2").asDouble(),
                    filter.get("lat2").asDouble()};
            lat = (box[1] + box[3]) / 2;
            lon = (box[0] + box[2]) / 2;
        }
        String label = CENTRES.entrySet().stream().min(java.util.Comparator.comparingDouble(
                e -> ExperimentRequests.distance(lat, lon, e.getValue()[0], e.getValue()[1]))).orElseThrow().getKey();
        int count = how.equals("EMPTY") ? 0 : how.equals("LARGER") ? limit + 1 : limit;
        ObjectNode root = JSON.createObjectNode();
        ArrayNode features = root.putArray("features");
        for (int i = 0; i < count; i++) {
            ObjectNode properties = features.addObject().put("type", "Feature").putObject("properties");
            double dLat = (i % 7) * 0.001;
            double dLon = (i % 5) * 0.001;
            properties.put("name", "Place " + i).put("lat", lat + dLat).put("lon", lon + dLon).put("place_id", "id" + i)
                    .put("country_code", how.equals("COUNTRY") && i == 0 ? "xx" : COUNTRY.get(label));
            if (!(how.equals("NOATTR") && i == 1)) {
                properties.putObject("datasource").put("attribution", "© OpenStreetMap contributors");
            }
            if (how.equals("OUTSIDE") && i == 2 && box == null) {
                properties.put("lat", lat + 0.2); // 22 km away
            }
            if (how.equals("CORNER") && i == 0 && box != null) {
                double[] c = CENTRES.get(label);
                // The corner of the square farthest from the circle's centre, a hair inside the square.
                properties.put("lat", Math.abs(box[1] - c[0]) > Math.abs(box[3] - c[0]) ? box[1] - 1e-4 : box[3] + 1e-4);
                properties.put("lon", Math.abs(box[0] - c[1]) > Math.abs(box[2] - c[1]) ? box[0] + 1e-4 : box[2] - 1e-4);
            }
            if (how.equals("OUTSIDESQUARE") && i == 0 && box != null) {
                properties.put("lat", box[1] + 0.5);
            }
        }
        return JSON.writeValueAsBytes(root);
    }

    @BeforeEach
    void setUp() throws IOException {
        centres = Files.createDirectories(work.resolve("saved"));
        for (var e : CENTRES.entrySet()) {
            String name = e.getKey().substring(0, 1).toUpperCase() + e.getKey().substring(1);
            Files.writeString(centres.resolve(e.getKey() + "-geocoding.json"), "{\"results\":[{\"name\":\"" + name
                    + "\",\"city\":\"" + name + "\",\"country_code\":\"" + COUNTRY.get(e.getKey()) + "\",\"result_type\":\"city\","
                    + "\"lat\":" + e.getValue()[0] + ",\"lon\":" + e.getValue()[1] + ",\"rank\":{\"confidence\":1}}]}");
        }
        out = work.resolve("experiment");
        clock = new FakeClock();
        transport = new FakeTransport();
        sleeps.clear();
    }

    private Config config(int phase, Integer remaining) {
        return new Config(ExperimentRunner.APPROVAL_VALUE, KEY, out, Path.of("D:/TripSync"), centres,
                Duration.ofMillis(1_100), URI.create("http://127.0.0.1:9/never"), phase, remaining, clock.now.minusSeconds(60),
                false, clock);
    }

    private Result run(int phase, Integer remaining) throws Exception {
        return ExperimentRunner.runPhase(config(phase, remaining), transport, millis -> {
            sleeps.add(millis);
            clock.now = clock.now.plusMillis(millis);
        });
    }

    private void refused(int phase, Integer remaining, String contains) {
        int calls = transport.bodies.size();
        assertThatThrownBy(() -> run(phase, remaining)).isInstanceOf(IllegalArgumentException.class)
                .hasMessageStartingWith("REFUSED").hasMessageContaining(contains);
        assertThat(transport.bodies).hasSize(calls); // nothing was sent
    }

    private void completePhase(int phase, int credits) throws Exception {
        assertThat(run(phase, 2900 - credits).phaseExecuted()).isTrue();
        ExperimentRunner.confirmPhase(out, phase, 100, 100 + credits, clock);
    }

    // --- authorisation and preconditions: refusals send nothing and leave no ledger ---

    @Test
    void aDryRunPlanListsEveryPhaseWithoutAKeyOrANetwork() throws Exception {
        String plan = ExperimentRunner.plan(ExperimentRunner.loadCentres(centres));

        assertThat(plan).contains("Phase 1", "Phase 2", "Phase 3", "Phase 4", "Total worst case: 37", "cap 40", "paris-D-NE")
                .doesNotContain(KEY);
        assertThat(transport.bodies).isEmpty();
        assertThat(out).doesNotExist();
    }

    @Test
    void withoutTheExactApprovalNothingRunsAndNothingIsWritten() {
        for (String approval : new String[] {null, "", "geoapify-40-credits", "yes"}) {
            Config c = new Config(approval, KEY, out, Path.of("D:/TripSync"), centres, Duration.ZERO, URI.create("http://127.0.0.1:9/"),
                    1, 2900, clock.now, false, clock);
            assertThatThrownBy(() -> ExperimentRunner.runPhase(c, transport, millis -> { }))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("approval");
        }
        assertThat(transport.bodies).isEmpty();
        assertThat(out).doesNotExist();
    }

    @Test
    void withoutAKeyNothingRuns() {
        Config c = new Config(ExperimentRunner.APPROVAL_VALUE, " ", out, Path.of("D:/TripSync"), centres, Duration.ZERO,
                URI.create("http://127.0.0.1:9/"), 1, 2900, clock.now, false, clock);

        assertThatThrownBy(() -> ExperimentRunner.runPhase(c, transport, millis -> { })).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("GEOAPIFY_API_KEY");
        assertThat(transport.bodies).isEmpty();
    }

    @Test
    void theMeasuredRemainingQuotaIsRequiredAndAtLeast340() {
        refused(1, null, "dashboard");
        refused(1, 339, "at least 340");
        refused(1, 0, "at least 340");
        refused(1, 3001, "cannot exceed");
        assertThat(out.resolve(ExperimentLedger.FILE)).doesNotExist();
    }

    @Test
    void aReadingEqualToTheDailyAllowanceIsNotAcceptedAsAMeasurementWithoutTheExplicitFlag() throws Exception {
        refused(1, 3000, "daily allowance");
        Config withFlag = new Config(ExperimentRunner.APPROVAL_VALUE, KEY, out, Path.of("D:/TripSync"), centres, Duration.ZERO,
                URI.create("http://127.0.0.1:9/"), 1, 3000, clock.now.minusSeconds(5), true, clock);

        assertThat(ExperimentRunner.runPhase(withFlag, transport, millis -> { }).phaseExecuted()).isTrue();
    }

    @Test
    void aStaleOrFutureDashboardReadingIsRefused() {
        Config stale = new Config(ExperimentRunner.APPROVAL_VALUE, KEY, out, Path.of("D:/TripSync"), centres, Duration.ZERO,
                URI.create("http://127.0.0.1:9/"), 1, 2900, clock.now.minus(Duration.ofMinutes(21)), false, clock);
        Config future = new Config(ExperimentRunner.APPROVAL_VALUE, KEY, out, Path.of("D:/TripSync"), centres, Duration.ZERO,
                URI.create("http://127.0.0.1:9/"), 1, 2900, clock.now.plus(Duration.ofMinutes(5)), false, clock);

        for (Config c : List.of(stale, future)) {
            assertThatThrownBy(() -> ExperimentRunner.runPhase(c, transport, millis -> { })).isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("minutes old");
        }
        assertThat(transport.bodies).isEmpty();
    }

    @Test
    void theRemainingQuotaMustLeaveTheReserveUntouched() {
        // Phase 1 can cost 13: 339 fails the 340 floor; the floor, not the sum, binds at 340.
        refused(1, 312, "at least 340");
    }

    @Test
    void theOutputDirectoryMustBeOutsideTheRepositoryAndNewOrEmpty() throws Exception {
        Path inside = Path.of("D:/TripSync/backend/target/experiment-test");
        Config c = new Config(ExperimentRunner.APPROVAL_VALUE, KEY, inside, Path.of("D:/TripSync"), centres, Duration.ZERO,
                URI.create("http://127.0.0.1:9/"), 1, 2900, clock.now, false, clock);
        assertThatThrownBy(() -> ExperimentRunner.runPhase(c, transport, millis -> { })).isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("outside the repository");

        Files.createDirectories(out);
        Files.writeString(out.resolve("something.txt"), "x");
        refused(1, 2900, "new or empty");
        assertThat(transport.bodies).isEmpty();
    }

    @Test
    void anEarlierRefusedAttemptDoesNotBlockTheNextOne() throws Exception {
        refused(1, 100, "at least 340"); // leaves at most an empty raw folder
        assertThat(run(1, 2900).phaseExecuted()).isTrue();
    }

    @Test
    void aLaterPhaseCannotStartAnExperiment() {
        refused(2, 2900, "Phase 1 must run first");
        assertThat(out.resolve(ExperimentLedger.FILE)).doesNotExist();
    }

    @Test
    void missingOrUnresolvableSavedDestinationsAreRefused() throws Exception {
        Files.delete(centres.resolve("kyoto-geocoding.json"));
        refused(1, 2900, "kyoto");
        Files.writeString(centres.resolve("kyoto-geocoding.json"), "{\"results\":[{\"name\":\"Elsewhere\",\"country_code\":\"jp\","
                + "\"result_type\":\"city\",\"lat\":1,\"lon\":1}]}");
        refused(1, 2900, "no longer resolves");
    }

    // --- a clean phase: counting, pacing, files ---

    @Test
    void phaseOneSendsTenRequestsCountsThirteenCreditsAndPacesThemAtLeastOneSecondApart() throws Exception {
        Result result = run(1, 2900);

        assertThat(result.phaseExecuted()).isTrue();
        assertThat(result.requests()).isEqualTo(10);
        assertThat(result.creditsMin()).isEqualTo(13).isEqualTo(result.creditsMax());
        assertThat(transport.bodies).hasSize(10);
        assertThat(sleeps).hasSize(9).allMatch(ms -> ms >= 1_000);
        for (int i = 1; i < transport.times.size(); i++) {
            assertThat(Duration.between(transport.times.get(i - 1), transport.times.get(i))).isGreaterThanOrEqualTo(Duration.ofMillis(1_000));
        }
        assertThat(transport.uris).allMatch(u -> u.toString().equals("http://127.0.0.1:9/never"));
        List<Entry> entries = ExperimentLedger.read(out).entries();
        assertThat(entries).hasSize(10).allMatch(e -> e.state() == State.OK);
        assertThat(out.resolve("raw").resolve("paris-L1.json")).exists();
        assertThat(out.resolve("raw").resolve("paris-D-SW.json")).exists();
    }

    @Test
    void theKeyIsNeverInARequestBodyAUrlOrAFile() throws Exception {
        run(1, 2900);

        for (byte[] body : transport.bodies) {
            assertThat(new String(body, StandardCharsets.UTF_8)).doesNotContain(KEY);
        }
        assertThat(transport.uris.toString()).doesNotContain(KEY);
        try (Stream<Path> files = Files.walk(out)) {
            for (Path file : files.filter(Files::isRegularFile).toList()) {
                assertThat(Files.readString(file)).doesNotContain(KEY);
            }
        }
    }

    @Test
    void theWholeExperimentRunsInFourConfirmedPhasesAndNeverCountsMoreThanTheCap() throws Exception {
        completePhase(1, 13);
        clock.now = clock.now.plusSeconds(60);
        // The quota reading must not exceed what remained after the previous phase.
        assertThat(run(2, 2874).phaseExecuted()).isTrue();
        ExperimentRunner.confirmPhase(out, 2, 113, 125, clock);
        assertThat(run(3, 2862).phaseExecuted()).isTrue();
        ExperimentRunner.confirmPhase(out, 3, 125, 134, clock);
        assertThat(run(4, 2853).phaseExecuted()).isTrue();
        ExperimentRunner.confirmPhase(out, 4, 134, 137, clock);

        ExperimentLedger ledger = ExperimentLedger.read(out);
        assertThat(ledger.creditsMax()).isEqualTo(37).isLessThanOrEqualTo(ExperimentPlan.MAX_CREDITS);
        assertThat(transport.bodies).hasSize(27);
        assertThat(ledger.entries().stream().map(Entry::id).distinct()).hasSize(27);
        assertThat(ExperimentRunner.status(out)).contains("ACTIVE").contains("phase 4: executed=true confirmed=true");
    }

    // --- phase boundaries and duplicate execution ---

    @Test
    void anExecutedPhaseCannotRunAgainAndTheNextNeedsTheDashboardConfirmation() throws Exception {
        run(1, 2900);
        int sent = transport.bodies.size();

        refused(1, 2900, "already executed");
        refused(2, 2900, "dashboard consumption confirmed");
        assertThat(transport.bodies).hasSize(sent);

        ExperimentRunner.confirmPhase(out, 1, 50, 63, clock);
        assertThatThrownBy(() -> ExperimentRunner.confirmPhase(out, 1, 50, 63, clock)).hasMessageContaining("already confirmed");
        refused(2, 2900, "inconsistent"); // more than 2900 - 13 cannot remain
        assertThat(run(2, 2800).phaseExecuted()).isTrue();
    }

    @Test
    void aPhaseThatWasNotExecutedCannotBeConfirmed() throws Exception {
        run(1, 2900);

        assertThatThrownBy(() -> ExperimentRunner.confirmPhase(out, 2, 1, 2, clock)).hasMessageContaining("not executed");
    }

    @Test
    void aDashboardMismatchStopsTheExperimentForGood() throws Exception {
        run(1, 2900);

        assertThatThrownBy(() -> ExperimentRunner.confirmPhase(out, 1, 100, 114, clock)).hasMessageContaining("STOPPED");
        assertThat(ExperimentLedger.read(out).stopped()).isTrue();
        assertThat(ExperimentLedger.read(out).stopReason()).startsWith("DASHBOARD_MISMATCH");
        refused(2, 2800, "never continued");
    }

    @Test
    void aDashboardDeltaBelowTheCountedCreditsIsAlsoAMismatch() throws Exception {
        run(1, 2900);

        assertThatThrownBy(() -> ExperimentRunner.confirmPhase(out, 1, 100, 112, clock)).hasMessageContaining("STOPPED");
    }

    /** Phases 1 to 3 done and confirmed; the sparse destination (phase 4) is the only place an empty answer is legitimate. */
    private void reachPhaseFour() throws Exception {
        assertThat(run(1, 2887).phaseExecuted()).isTrue();
        ExperimentRunner.confirmPhase(out, 1, 100, 113, clock);
        assertThat(run(2, 2874).phaseExecuted()).isTrue();
        ExperimentRunner.confirmPhase(out, 2, 113, 125, clock);
        assertThat(run(3, 2862).phaseExecuted()).isTrue();
        ExperimentRunner.confirmPhase(out, 3, 125, 134, clock);
    }

    @Test
    void aZeroResultRequestForTheSparseDestinationMakesTheCostARangeAndEitherEndIsAccepted() throws Exception {
        reachPhaseFour();
        int first = transport.bodies.size();
        transport.mode = n -> n == first + 1 ? "EMPTY" : "OK"; // the second Obidos request returns nothing
        Result result = run(4, 2853);

        assertThat(result.phaseExecuted()).isTrue();
        assertThat(result.creditsMin()).isEqualTo(1); // L1 returned 20 places; the empty L3 may have cost nothing
        assertThat(result.creditsMax()).isEqualTo(2); // ...or one credit
        ExperimentRunner.confirmPhase(out, 4, 134, 135, clock);
    }

    @Test
    void aZeroResultPhaseAcceptsTheUpperEndToo() throws Exception {
        reachPhaseFour();
        int first = transport.bodies.size();
        transport.mode = n -> n == first + 1 ? "EMPTY" : "OK";
        run(4, 2853);

        ExperimentRunner.confirmPhase(out, 4, 134, 136, clock);
        assertThat(ExperimentLedger.read(out).confirmed(4)).isTrue();
    }

    @Test
    void anEmptyAnswerForALargeCityStopsTheExperiment() throws Exception {
        transport.mode = n -> n == 4 ? "EMPTY" : "OK";
        Result result = run(1, 2900);

        assertThat(result.stopReason()).isEqualTo("EMPTY_ANSWER");
        assertThat(result.phaseExecuted()).isFalse();
        refused(1, 2900, "never continued");
    }

    @Test
    void anEmptySquareStopsTheExperimentBeforeTheOtherQuadrantsAreSpent() throws Exception {
        transport.mode = n -> n == 6 ? "EMPTY" : "OK"; // the first quadrant: a wrong rect corner order looks like this
        Result result = run(1, 2900);

        assertThat(result.stopReason()).isEqualTo("EMPTY_ANSWER");
        assertThat(transport.bodies).hasSize(7);
    }

    @Test
    void theDashboardReadingsAreValidatedAndABadInputDoesNotStopTheExperiment() throws Exception {
        run(1, 2900);

        for (int[] bad : new int[][] {{-1, 12}, {100, -1}, {120, 100}}) {
            assertThatThrownBy(() -> ExperimentRunner.confirmPhase(out, 1, bad[0], bad[1], clock))
                    .isInstanceOf(IllegalArgumentException.class).hasMessageStartingWith("REFUSED");
        }
        assertThat(ExperimentLedger.read(out).stopped()).isFalse();
        ExperimentRunner.confirmPhase(out, 1, 100, 113, clock);
        assertThat(ExperimentLedger.read(out).confirmed(1)).isTrue();
    }

    @Test
    void aSecondExperimentForTheSameSavedDestinationsIsRefusedSoTheCapIsGlobal() throws Exception {
        run(1, 2900);
        Path elsewhere = work.resolve("another");
        Config c = new Config(ExperimentRunner.APPROVAL_VALUE, KEY, elsewhere, Path.of("D:/TripSync"), centres,
                Duration.ZERO, URI.create("http://127.0.0.1:9/never"), 1, 2900, clock.now, false, clock);
        int calls = transport.bodies.size();

        assertThatThrownBy(() -> ExperimentRunner.runPhase(c, transport, millis -> { }))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("already started");
        assertThat(transport.bodies).hasSize(calls);
        assertThat(elsewhere).doesNotExist();
    }

    @Test
    void theKeyIsNeverSentToAnotherHostAndNeverPrinted() {
        Config c = new Config(ExperimentRunner.APPROVAL_VALUE, KEY, out, Path.of("D:/TripSync"), centres, Duration.ZERO,
                URI.create("https://example.com/v2/places"), 1, 2900, clock.now, false, clock);

        assertThatThrownBy(() -> ExperimentRunner.runPhase(c, transport, millis -> { })).hasMessageContaining("only ever sent");
        assertThat(c.toString()).doesNotContain(KEY);
        assertThat(transport.bodies).isEmpty();
    }

    @Test
    void aConcurrentOrCrashedRunLeavesALockThatRefusesTheNextOne() throws Exception {
        completePhase(1, 13);
        Files.createFile(out.resolve("run.lock"));

        refused(2, 2800, "another run");
    }

    @Test
    void aSavedDestinationFileThatChangedBetweenPhasesIsRefused() throws Exception {
        completePhase(1, 13);
        Files.writeString(centres.resolve("lisbon-geocoding.json"), "{\"results\":[{\"name\":\"Lisbon\",\"country_code\":\"pt\","
                + "\"result_type\":\"city\",\"lat\":38.9,\"lon\":-9.3,\"rank\":{\"confidence\":1}}]}");

        refused(2, 2800, "saved destination resolution changed");
    }

    // --- every stop condition ---

    private void stops(String mode, int atCall, String reason) throws Exception {
        transport.mode = n -> n == atCall ? mode : "OK";
        Result result = run(1, 2900);

        assertThat(result.phaseExecuted()).isFalse();
        assertThat(result.stopReason()).isEqualTo(reason);
        assertThat(transport.bodies).hasSize(atCall + 1); // nothing was sent after the anomaly
        ExperimentLedger ledger = ExperimentLedger.read(out);
        assertThat(ledger.stopped()).isTrue();
        assertThat(ledger.stopReason()).isEqualTo(reason);
        // Never continued: neither the phase nor the next one, nor a confirmation.
        refused(1, 2900, "never continued");
        assertThatThrownBy(() -> ExperimentRunner.confirmPhase(out, 1, 1, 2, clock)).hasMessageContaining("stopped");
    }

    @Test
    void aFeatureWithoutAttributionStops() throws Exception {
        stops("NOATTR", 1, "MISSING_ATTRIBUTION");
    }

    @Test
    void aFeatureOutsideTheCircleStops() throws Exception {
        stops("OUTSIDE", 2, "FEATURE_OUTSIDE_CIRCLE");
    }

    @Test
    void anAnswerLargerThanAskedStopsAndIsCountedByWhatWasReturned() throws Exception {
        stops("LARGER", 0, "ANSWER_LARGER_THAN_ASKED");
        assertThat(ExperimentLedger.read(out).entries().get(0).min()).isEqualTo(2); // 21 places = 2 credits
    }

    @Test
    void aFeatureOfAnotherCountryStops() throws Exception {
        stops("COUNTRY", 3, "WRONG_COUNTRY");
    }

    @Test
    void malformedJsonAndAWrongShapeStop() throws Exception {
        stops("BADJSON", 0, "MALFORMED_JSON");
    }

    @Test
    void anAnswerWithoutAFeatureArrayStops() throws Exception {
        stops("SHAPE", 1, "MALFORMED_SHAPE");
    }

    @Test
    void aTransportFailureStopsWithoutRetryAndIsCountedAtItsWorstCase() throws Exception {
        transport.mode = n -> n == 3 ? "FAIL" : "OK";
        Result result = run(1, 2900);

        assertThat(result.stopReason()).isEqualTo("REQUEST_FAILED:SERVER_ERROR");
        assertThat(transport.bodies).hasSize(4); // no retry, nothing after
        ExperimentLedger ledger = ExperimentLedger.read(out);
        Entry failed = ledger.entries().get(3);
        assertThat(failed.state()).isEqualTo(State.FAILED);
        assertThat(failed.min()).isZero();
        assertThat(failed.max()).isEqualTo(failed.worst());
        assertThat(ledger.creditsMax()).isGreaterThanOrEqualTo(1 + 1 + 2 + 3);
    }

    @Test
    void theKeyInAnAnswerStopsAndIsRedactedFromTheSavedFile() throws Exception {
        transport.mode = n -> n == 0 ? "ECHOKEY" : "OK";
        Result result = run(1, 2900);

        assertThat(result.stopReason()).isEqualTo("KEY_IN_ANSWER");
        assertThat(Files.readString(out.resolve("raw").resolve("paris-L1.json"))).doesNotContain(KEY).contains("[REDACTED]");
    }

    @Test
    void aSquareRequestsCornerBeyondTheCircleIsCountedNotSilentlyKeptAndDoesNotStop() throws Exception {
        transport.mode = n -> n >= 6 ? "CORNER" : "OK";
        Result result = run(1, 2900);

        assertThat(result.phaseExecuted()).isTrue();
        List<Entry> squares = ExperimentLedger.read(out).entries().subList(6, 10);
        assertThat(squares).allMatch(e -> e.outOfCircle() >= 1);
    }

    @Test
    void aFeatureOutsideTheSquareItselfStops() throws Exception {
        stops("OUTSIDESQUARE", 6, "FEATURE_OUTSIDE_SQUARE");
    }

    @Test
    void theCreditCapStopsBeforeTheRequestThatWouldExceedItAndNeverSendsIt() throws Exception {
        // 30 credits are already on the ledger (an earlier experiment that was kept in the same directory).
        Files.createDirectories(out);
        ExperimentLedger ledger = ExperimentLedger.open(out, ExperimentPlan.hash(), ExperimentRunner.centresDigest(centres),
                clock.now.toString());
        ledger.sent("earlier", 9, 30);
        ledger.outcome("earlier", State.OK, 30, 30, 600, 0, "");

        Result result = run(1, 2900);

        assertThat(result.stopReason()).isEqualTo("CREDIT_CAP");
        assertThat(ExperimentLedger.read(out).creditsMax()).isLessThanOrEqualTo(ExperimentPlan.MAX_CREDITS);
        assertThat(transport.bodies.size()).isLessThan(10);
    }

    @Test
    void aCrashBetweenSendingAndRecordingLeavesAnInFlightRequestAndTheExperimentIsNotResumed() throws Exception {
        transport.mode = n -> n == 2 ? "THROW" : "OK";
        assertThatThrownBy(() -> run(1, 2900)).isInstanceOf(IllegalStateException.class);

        ExperimentLedger ledger = ExperimentLedger.read(out);
        assertThat(ledger.inFlight()).isTrue();
        assertThat(ledger.creditsMax()).isGreaterThanOrEqualTo(1 + 1 + 2); // the unknown request counts at its worst case
        assertThat(out.resolve("run.lock")).doesNotExist();
        refused(1, 2900, "interrupted");
        // What was saved can still be evaluated offline, with no request.
        assertThat(out.resolve("raw").resolve("paris-L1.json")).exists();
        assertThat(ExperimentRunner.status(out)).contains("in flight: true");
    }

    @Test
    void aLedgerOfAnotherMatrixIsRefused() throws Exception {
        Files.createDirectories(out);
        ExperimentLedger.open(out, "0".repeat(64), ExperimentRunner.centresDigest(centres), clock.now.toString());

        refused(1, 2900, "different experiment matrix");
    }

    @Test
    void everyStepOfEveryPhaseWasSentOnceWithTheBodyTheMatrixDefines() throws Exception {
        run(1, 2900);
        List<Step> steps = ExperimentPlan.phase(1);

        for (int i = 0; i < steps.size(); i++) {
            double[] c = CENTRES.get("paris");
            assertThat(transport.bodies.get(i)).isEqualTo(ExperimentRequests.body(steps.get(i), c[0], c[1], ExperimentPlan.RADIUS_METERS));
        }
    }

    // --- controlled recovery after one transport timeout (Phase 12.3C.1D) ---

    private static final String RECOVERY = ExperimentRunner.RECOVERY_APPROVAL_VALUE;
    private static final Instant ORIGINAL_READ = Instant.parse("2026-12-10T09:59:00Z");

    /** Phase 1 whose second request (paris-L2) times out: the situation the recovery exists for. */
    private ExperimentLedger timedOutAtL2() throws Exception {
        transport.mode = n -> n == 1 ? "TIMEOUT" : "OK";
        Result result = run(1, 2960);
        assertThat(result.stopReason()).isEqualTo("REQUEST_FAILED:TIMEOUT");
        transport.mode = n -> "OK";
        return ExperimentLedger.read(out);
    }

    private Result recover(String approval, int fresh, Instant freshReadAt) throws Exception {
        Config c = new Config(ExperimentRunner.APPROVAL_VALUE, KEY, out, Path.of("D:/TripSync"), centres, Duration.ofMillis(1_100),
                URI.create("http://127.0.0.1:9/never"), 1, fresh, freshReadAt, false, clock);
        return ExperimentRunner.recoverAfterTimeout(c, approval, 2960, ORIGINAL_READ, transport, millis -> {
            sleeps.add(millis);
            clock.now = clock.now.plusMillis(millis);
        });
    }

    @Test
    void aTimeoutOfL2CanBeRecoveredOnceAndTheRestOfParisThenRuns() throws Exception {
        ExperimentLedger before = timedOutAtL2();
        assertThat(before.creditsMin()).isEqualTo(1);
        assertThat(before.creditsMax()).isEqualTo(2); // L1 certain; the timed-out L2 counted at its worst case
        int sentBefore = transport.bodies.size();

        Result result = recover(RECOVERY, 2958, clock.now);

        assertThat(result.phaseExecuted()).isTrue();
        assertThat(result.stopReason()).isNull();
        assertThat(transport.bodies).hasSize(sentBefore + 9); // L2 again, L3, L4, shopping, nightlife, four quadrants
        ExperimentLedger after = ExperimentLedger.read(out);
        assertThat(after.entries()).extracting(Entry::id).containsExactly("paris-L1", "paris-L2", "paris-L2#2", "paris-L3",
                "paris-L4", "paris-shopping", "paris-nightlife", "paris-D-NE", "paris-D-NW", "paris-D-SE", "paris-D-SW");
        assertThat(after.creditsMax()).isEqualTo(14).isLessThanOrEqualTo(ExperimentPlan.MAX_CREDITS);
        assertThat(after.creditsMin(1)).isEqualTo(13);
        assertThat(after.recoveries()).isEqualTo(1);
        assertThat(after.executed(1)).isTrue();
        assertThat(after.measuredRemaining(1)).isEqualTo(2960); // the phase's reference reading stays the original one
        ExperimentRunner.confirmPhase(out, 1, 40, 53, clock); // 13 credits: inside the counted range 13 to 14
        assertThat(ExperimentLedger.read(out).confirmed(1)).isTrue();
    }

    @Test
    void theRecoveryNeedsItsOwnExplicitAuthorisationAndChangesNothingWithoutIt() throws Exception {
        timedOutAtL2();
        String ledgerBefore = Files.readString(out.resolve("ledger.json"));
        int sent = transport.bodies.size();

        for (String approval : new String[] {null, "", "yes", ExperimentRunner.APPROVAL_VALUE}) {
            assertThatThrownBy(() -> recover(approval, 2958, clock.now)).isInstanceOf(IllegalArgumentException.class)
                    .hasMessageStartingWith("REFUSED").hasMessageContaining("recovery approval");
        }
        assertThat(transport.bodies).hasSize(sent);
        assertThat(Files.readString(out.resolve("ledger.json"))).isEqualTo(ledgerBefore);
    }

    @Test
    void historicalEvidenceIsPreservedAndTheOriginalTimeoutStaysRecorded() throws Exception {
        timedOutAtL2();
        String l1Answer = Files.readString(out.resolve("raw").resolve("paris-L1.json"));
        String marker = Files.readString(centres.resolve(ExperimentRunner.STARTED_MARKER));
        JsonNode original = JSON.readTree(Files.readString(out.resolve("ledger.json")));

        recover(RECOVERY, 2958, clock.now);

        JsonNode after = JSON.readTree(Files.readString(out.resolve("ledger.json")));
        assertThat(after.get("matrixHash")).isEqualTo(original.get("matrixHash"));
        assertThat(after.get("centresDigest")).isEqualTo(original.get("centresDigest"));
        assertThat(after.get("createdAt")).isEqualTo(original.get("createdAt"));
        assertThat(after.get("entries").get(0)).isEqualTo(original.get("entries").get(0));
        assertThat(after.get("entries").get(1)).isEqualTo(original.get("entries").get(1)); // FAILED, TIMEOUT, worst case
        assertThat(after.get("entries").get(1).get("note").asString()).isEqualTo("TIMEOUT");
        assertThat(after.get("stopHistory").get(0).get("reason").asString()).isEqualTo("REQUEST_FAILED:TIMEOUT");
        assertThat(after.get("recoveries")).hasSize(1);
        assertThat(Files.readString(out.resolve("raw").resolve("paris-L1.json"))).isEqualTo(l1Answer);
        assertThat(Files.readString(centres.resolve(ExperimentRunner.STARTED_MARKER))).isEqualTo(marker);
        assertThat(out.resolve("raw").resolve("paris-L2-attempt2.json")).exists();
        assertThat(out.resolve("raw").resolve("paris-L2.json")).doesNotExist(); // nothing was ever saved for the timeout
    }

    @Test
    void aSuccessfulRequestIsNeverRepeatedByTheRecovery() throws Exception {
        timedOutAtL2();
        byte[] l1 = transport.bodies.get(0);
        int sent = transport.bodies.size();

        recover(RECOVERY, 2958, clock.now);

        assertThat(transport.bodies.subList(sent, transport.bodies.size())).noneMatch(b -> java.util.Arrays.equals(b, l1));
        assertThat(transport.bodies.subList(sent, transport.bodies.size())).doesNotHaveDuplicates();
    }

    @Test
    void theRecoveryIsRefusedWhenTheFreshReadingCannotBeExplainedByTheOriginalRun() throws Exception {
        timedOutAtL2();
        int sent = transport.bodies.size();

        // The original run can explain 2958 or 2959 remaining (1 certain credit, plus 0 or 1 for the timed-out request).
        for (int fresh : new int[] {2960, 2957, 2900, 330}) {
            assertThatThrownBy(() -> recover(RECOVERY, fresh, clock.now)).isInstanceOf(IllegalArgumentException.class)
                    .hasMessageStartingWith("REFUSED");
        }
        assertThat(transport.bodies).hasSize(sent);
        assertThat(ExperimentLedger.read(out).recoveries()).isZero();
        recover(RECOVERY, 2959, clock.now); // the other end of the explained range is accepted
    }

    @Test
    void aFreshReadingTakenBeforeTheOriginalRunOrTooOldIsRefused() throws Exception {
        timedOutAtL2();
        int sent = transport.bodies.size();

        assertThatThrownBy(() -> recover(RECOVERY, 2958, Instant.parse("2026-12-10T09:00:00Z"))).hasMessageStartingWith("REFUSED");
        assertThatThrownBy(() -> recover(RECOVERY, 2958, clock.now.plus(Duration.ofMinutes(5)))).hasMessageStartingWith("REFUSED");
        assertThat(transport.bodies).hasSize(sent);
    }

    @Test
    void theCumulativeCapStillAppliesToARecovery() throws Exception {
        timedOutAtL2();
        ExperimentLedger ledger = ExperimentLedger.open(out, ExperimentPlan.hash(),
                ExperimentRunner.centresDigest(centres), "x");
        ledger.sent("earlier", 2, 30);
        ledger.outcome("earlier", State.OK, 30, 30, 600, 0, "");
        int sent = transport.bodies.size();

        assertThatThrownBy(() -> recover(RECOVERY, 2958, clock.now)).hasMessageStartingWith("REFUSED")
                .hasMessageContaining("cap");
        assertThat(transport.bodies).hasSize(sent);
    }

    @Test
    void aSecondTimeoutStopsForGoodAndNoSecondRecoveryExists() throws Exception {
        timedOutAtL2();
        transport.mode = n -> n == 2 ? "TIMEOUT" : "OK"; // the replacement L2 times out too

        Result result = recover(RECOVERY, 2958, clock.now);

        assertThat(result.stopReason()).isEqualTo("REQUEST_FAILED:TIMEOUT");
        assertThat(result.phaseExecuted()).isFalse();
        ExperimentLedger ledger = ExperimentLedger.read(out);
        assertThat(ledger.stopped()).isTrue();
        assertThat(ledger.creditsMax()).isEqualTo(3); // L1, the first timeout and the second, each at its worst case
        int sent = transport.bodies.size();
        assertThatThrownBy(() -> recover(RECOVERY, 2957, clock.now)).hasMessageContaining("already used");
        assertThat(transport.bodies).hasSize(sent);
    }

    @Test
    void onlyATimeoutCanBeRecoveredEveryOtherStopStaysFinal() throws Exception {
        String[] modes = {"FAIL", "BADJSON", "SHAPE", "NOATTR", "COUNTRY", "OUTSIDE", "ECHOKEY", "LARGER"};
        for (String mode : modes) {
            Files.deleteIfExists(centres.resolve(ExperimentRunner.STARTED_MARKER));
            out = work.resolve("exp-" + mode);
            transport = new FakeTransport();
            transport.mode = n -> n == 1 ? mode : "OK";
            assertThat(run(1, 2960).stopReason()).isNotNull();
            transport.mode = n -> "OK";
            int sent = transport.bodies.size();

            assertThatThrownBy(() -> recover(RECOVERY, 2958, clock.now)).as(mode).isInstanceOf(IllegalArgumentException.class)
                    .hasMessageContaining("transport timeout");
            assertThat(transport.bodies).as(mode).hasSize(sent);
        }
    }

    @Test
    void aRunThatIsActiveOrCrashedBlocksTheRecovery() throws Exception {
        timedOutAtL2();
        Files.createFile(out.resolve("run.lock"));
        int sent = transport.bodies.size();

        assertThatThrownBy(() -> recover(RECOVERY, 2958, clock.now)).hasMessageContaining("another run");
        assertThat(transport.bodies).hasSize(sent);
        assertThat(ExperimentLedger.read(out).stopped()).isTrue();
    }

    @Test
    void anExperimentThatNeverTimedOutHasNothingToRecover() throws Exception {
        run(1, 2960);

        assertThatThrownBy(() -> recover(RECOVERY, 2958, clock.now)).hasMessageStartingWith("REFUSED");
    }

    @Test
    void everyRequestRecordsItsElapsedTimeFromAMonotonicClockEvenWhenItFailed() throws Exception {
        java.util.concurrent.atomic.AtomicLong ticks = new java.util.concurrent.atomic.AtomicLong();
        ExperimentRunner.nanoClock = () -> ticks.addAndGet(125_000_000L); // every reading is 125 ms later
        try {
            transport.mode = n -> n == 1 ? "TIMEOUT" : "OK";
            run(1, 2960);
            ExperimentLedger ledger = ExperimentLedger.read(out);
            assertThat(ledger.entries()).extracting(Entry::elapsedMillis).containsExactly(125L, 125L);
            assertThat(ledger.entries().get(1).state()).isEqualTo(State.FAILED);
            assertThat(ExperimentRunner.status(out)).contains("elapsed 125 ms");
        } finally {
            ExperimentRunner.nanoClock = System::nanoTime;
        }
    }

    @Test
    void theFrozenReferenceListIsVerifiedByTheRecovery() {
        assertThat(ExperimentRunner.referencesSha256()).isEqualTo(ExperimentRunner.FROZEN_REFERENCES_SHA256);
        assertThat(ExperimentRunner.EXPERIMENT_DEADLINE).isEqualTo(Duration.ofSeconds(30));
    }

    @Test
    void theStoppedLedgerIsSnapshottedByteForByteBeforeTheRecoveryChangesAnything() throws Exception {
        timedOutAtL2();
        byte[] stopped = Files.readAllBytes(out.resolve("ledger.json"));

        recover(RECOVERY, 2958, clock.now);

        assertThat(Files.readAllBytes(out.resolve("ledger.pre-recovery.json"))).isEqualTo(stopped);
        assertThat(Files.readAllBytes(out.resolve("ledger.json"))).isNotEqualTo(stopped);
    }

    @Test
    void aCrashRightAfterTheRecoveryLeavesAnInterruptedExperimentNotAWastedRecovery() throws Exception {
        timedOutAtL2();
        transport.mode = n -> "THROW"; // the process dies when the replacement request is sent

        assertThatThrownBy(() -> recover(RECOVERY, 2958, clock.now)).isInstanceOf(IllegalStateException.class);

        ExperimentLedger ledger = ExperimentLedger.read(out);
        assertThat(ledger.inFlight()).isTrue();
        assertThat(ledger.entries()).extracting(Entry::id).containsExactly("paris-L1", "paris-L2", "paris-L2#2");
        assertThat(ledger.creditsMax()).isEqualTo(3); // L1 + the first timeout + the replacement, each at its worst case
        assertThat(ExperimentRunner.status(out)).contains("in flight: true").contains("[REQUEST_FAILED:TIMEOUT]");
        int sent = transport.bodies.size();
        transport.mode = n -> "OK";
        assertThatThrownBy(() -> recover(RECOVERY, 2957, clock.now)).hasMessageStartingWith("REFUSED");
        assertThatThrownBy(() -> run(1, 2957)).hasMessageStartingWith("REFUSED");
        assertThatThrownBy(() -> run(2, 2957)).hasMessageStartingWith("REFUSED");
        assertThatThrownBy(() -> ExperimentRunner.confirmPhase(out, 1, 40, 42, clock)).hasMessageStartingWith("REFUSED");
        assertThat(transport.bodies).hasSize(sent);
    }

    @Test
    void phaseTwoAfterARecoveredPhaseOneIsCheckedAgainstTheOriginalReadingAndTheWholePhaseDelta() throws Exception {
        timedOutAtL2();
        recover(RECOVERY, 2958, clock.now);
        ExperimentRunner.confirmPhase(out, 1, 40, 53, clock); // the whole phase: 13 credits from the original reading

        refused(2, 2950, "inconsistent"); // 2960 - 13 = 2947 at most
        assertThat(run(2, 2947).phaseExecuted()).isTrue();
    }
}
