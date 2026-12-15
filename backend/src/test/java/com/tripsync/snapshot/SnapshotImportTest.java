package com.tripsync.snapshot;

import static com.tripsync.snapshot.SnapshotFixtures.goodAnswer;
import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.snapshot.SnapshotFixtures.FakeTransport;
import com.tripsync.snapshot.SnapshotFixtures.MemoryStore;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The {@code import} command, on synthetic answers and an in-memory store. No request is ever made. */
class SnapshotImportTest {

    private static final String FETCHED = "2026-12-09T08:00:00Z";

    @TempDir
    Path temp;

    private final FakeTransport transport = new FakeTransport();
    private final MemoryStore store = new MemoryStore();
    private final Clock clock = Clock.fixed(Instant.parse("2026-12-11T12:00:00Z"), ZoneOffset.UTC);
    private String output = "";

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String queryHash() {
        return sha256(SnapshotRefresh.query(new SnapshotRefresh.Request("Cidade Sintética", "pt", 38.7, -9.15, 8000,
                List.of("pt", "en"), false, false, null)).getBytes(StandardCharsets.UTF_8));
    }

    private int run(byte[] file, String queryHash, String fileHash, String fetchedAt, String... more)
            throws IOException {
        Path path = temp.resolve("answer.json");
        Files.write(path, file);
        List<String> args = new ArrayList<>(List.of("import", "--city", "Cidade Sintética", "--country", "PT", "--lat",
                "38.7", "--lon", "-9.15", "--languages", "pt,en", "--file", path.toString(), "--sha256", fileHash,
                "--query-sha256", queryHash, "--fetched-at", fetchedAt));
        args.addAll(List.of(more));
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        PrintStream print = new PrintStream(out, true, StandardCharsets.UTF_8);
        int code = SnapshotCli.run(args.toArray(String[]::new), Map.of(), print, print, transport, clock, store);
        output = out.toString(StandardCharsets.UTF_8);
        return code;
    }

    private int load(byte[] file, String fetchedAt, String... more) throws IOException {
        return run(file, queryHash(), sha256(file), fetchedAt, more);
    }

    @Test
    void aSavedAnswerIsActivatedWithItsOwnFetchTimeAndNoRequest() throws IOException {
        assertThat(load(goodAnswer(30), FETCHED)).isZero();

        assertThat(output).contains("outcome=ACTIVATED").contains("places=30");
        SnapshotMeta active = store.active("cidade sintetica|pt").orElseThrow();
        assertThat(active.fetchedAt()).isEqualTo(Instant.parse(FETCHED));
        assertThat(active.classPolicyVersion()).isEqualTo(WikidataClassPolicy.VERSION);
        assertThat(active.matches(store.places(active.id(), 100))).isTrue();
        assertThat(transport.queries).isEmpty();
    }

    @Test
    void theSameAnswerIsNotImportedTwiceAndAnOlderOneNeverReplacesIt() throws IOException {
        load(goodAnswer(30), FETCHED);

        assertThat(load(goodAnswer(30), FETCHED)).isZero();
        assertThat(output).contains("outcome=SKIPPED_ALREADY_IMPORTED");
        assertThat(load(goodAnswer(31), "2026-12-01T00:00:00Z")).isEqualTo(1);
        assertThat(output).contains("OLDER_THAN_ACTIVE");
        assertThat(store.activations).isEqualTo(1);
    }

    @Test
    void aDryRunChecksAndWritesNothing() throws IOException {
        assertThat(load(goodAnswer(30), FETCHED, "--dry-run")).isZero();

        assertThat(output).contains("outcome=DRY_RUN_ACCEPTED");
        assertThat(store.activations).isZero();
    }

    @Test
    void anotherFileOrAnotherQueryIsRefused() throws IOException {
        byte[] file = goodAnswer(30);

        assertThat(run(file, queryHash(), "0".repeat(64), FETCHED)).isEqualTo(1);
        assertThat(output).contains("FILE_MISMATCH");
        assertThat(run(file, "0".repeat(64), sha256(file), FETCHED)).isEqualTo(1);
        assertThat(output).contains("QUERY_MISMATCH");
        assertThat(store.activations).isZero();
    }

    @Test
    void anImpossibleOrExpiredFetchTimeAndARefusedAnswerChangeNothing() throws IOException {
        for (String time : List.of("2027-01-01T00:00:00Z", "2020-01-01T00:00:00Z")) {
            assertThat(load(goodAnswer(30), time)).isEqualTo(1);
            assertThat(output).contains("FETCH_TIME_OUT_OF_RANGE");
        }
        assertThat(load(goodAnswer(30), "yesterday")).isEqualTo(2);
        assertThat(load(goodAnswer(2), FETCHED)).isEqualTo(1);
        assertThat(output).contains("REJECTED:");
        assertThat(load("not json".getBytes(StandardCharsets.UTF_8), FETCHED)).isEqualTo(1);
        assertThat(store.activations).isZero();
    }
}
