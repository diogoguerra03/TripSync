package com.tripsync.snapshot;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.snapshot.SnapshotFixtures.FakeTransport;
import com.tripsync.snapshot.SnapshotFixtures.MemoryStore;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import org.junit.jupiter.api.Test;

class SnapshotCliTest {

    private static final String AGENT = "TripSyncSnapshots/0.1 (ops-contact-placeholder)";
    private static final String[] DESTINATION = {"--city", "Cidade Sintética", "--country", "PT", "--lat", "38.7", "--lon",
        "-9.15"};

    private final ByteArrayOutputStream out = new ByteArrayOutputStream();
    private final ByteArrayOutputStream err = new ByteArrayOutputStream();
    private final FakeTransport transport = new FakeTransport();
    private final MemoryStore store = new MemoryStore();
    private final Clock clock = Clock.fixed(Instant.parse("2026-12-09T12:00:00Z"), ZoneOffset.UTC);

    private int run(Map<String, String> env, String command, String... more) {
        String[] args = new String[1 + DESTINATION.length + more.length];
        args[0] = command;
        System.arraycopy(DESTINATION, 0, args, 1, DESTINATION.length);
        System.arraycopy(more, 0, args, 1 + DESTINATION.length, more.length);
        return SnapshotCli.run(args, env, new PrintStream(out, true, StandardCharsets.UTF_8),
                new PrintStream(err, true, StandardCharsets.UTF_8), transport, clock, store);
    }

    private String output() {
        return out.toString(StandardCharsets.UTF_8) + err.toString(StandardCharsets.UTF_8);
    }

    @Test
    void printQueryShowsTheExactRequestWithoutNetworkDatabaseOrUserAgent() {
        int code = run(Map.of(), "print-query", "--languages", "pt");

        assertThat(code).isZero();
        assertThat(out.toString(StandardCharsets.UTF_8)).contains("SELECT ?item ?loc").contains("LIMIT 500")
                .contains("FILTER(LANG(?l0) = \"pt\")").contains("FILTER(LANG(?l1) = \"en\")");
        assertThat(transport.queries).isEmpty();
    }

    @Test
    void aRefreshNeedsAnInformativeUserAgentFromTheEnvironment() {
        assertThat(run(Map.of(), "refresh")).isEqualTo(2);
        assertThat(run(Map.of("WIKIDATA_USER_AGENT", "curl/8"), "refresh")).isEqualTo(2);
        assertThat(run(Map.of("WIKIDATA_USER_AGENT", "Bot/1 ()"), "refresh")).isEqualTo(2);
        assertThat(run(Map.of("WIKIDATA_USER_AGENT", "Bot/1 (x)\nInjected: header"), "refresh")).isEqualTo(2);
        assertThat(transport.queries).isEmpty();
        assertThat(output()).contains("WIKIDATA_USER_AGENT");
    }

    @Test
    void aRefreshReportsOnlyNumbersAndNeverEchoesTheUserAgentOrAnswerText() {
        int code = run(Map.of("WIKIDATA_USER_AGENT", AGENT, "POSTGRES_PASSWORD", "hunter2"), "refresh");

        assertThat(code).isZero();
        assertThat(output()).contains("outcome=ACTIVATED").contains("places=30");
        assertThat(output()).doesNotContain(AGENT).doesNotContain("ops-contact-placeholder").doesNotContain("hunter2")
                .doesNotContain("Lugar").doesNotContain("Q1000");
        assertThat(transport.agents).containsExactly(AGENT);
    }

    @Test
    void aDryRunWritesNothingAndSaysSo() {
        int code = run(Map.of("WIKIDATA_USER_AGENT", AGENT), "refresh", "--dry-run");

        assertThat(code).isZero();
        assertThat(output()).contains("outcome=DRY_RUN_ACCEPTED");
        assertThat(store.activations).isZero();
    }

    @Test
    void aFailedRefreshExitsNonZeroWithABareReason() {
        transport.failure = new SnapshotException("RATE_LIMITED");

        int code = run(Map.of("WIKIDATA_USER_AGENT", AGENT), "refresh");

        assertThat(code).isEqualTo(1);
        assertThat(output()).contains("outcome=FAILED reason=RATE_LIMITED");
    }

    @Test
    void statusDoesNotNeedTheNetworkOrAUserAgent() {
        run(Map.of("WIKIDATA_USER_AGENT", AGENT), "refresh");
        out.reset();

        assertThat(run(Map.of(), "status")).isZero();
        assertThat(output()).contains("active=places=30").contains("previous=none");
    }

    @Test
    void badOptionsAreRefusedBeforeAnythingElse() {
        assertThat(run(Map.of("WIKIDATA_USER_AGENT", AGENT), "refresh", "--radius-m", "-5")).isEqualTo(2);
        assertThat(run(Map.of("WIKIDATA_USER_AGENT", AGENT), "refresh", "--radius-m", "0")).isEqualTo(2);
        assertThat(output()).contains("invalid or missing option");
        assertThat(run(Map.of(), "refresh", "--languages", "pt,EN!")).isEqualTo(2);
        assertThat(run(Map.of(), "frobnicate")).isEqualTo(2);
        assertThat(SnapshotCli.run(new String[0], Map.of(), new PrintStream(out), new PrintStream(err), transport, clock,
                store)).isEqualTo(2);
        assertThat(transport.queries).isEmpty();
    }
}
