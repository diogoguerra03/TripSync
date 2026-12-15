package com.tripsync.places.experiment;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The record of what an experiment did, kept in {@code ledger.json} in the output directory (outside the repository).
 * It is written BEFORE a request is sent (state SENT, counted at its worst case) and again after the outcome, so that
 * a crash can never lose a request or its cost, a completed phase can never run twice, and an interrupted run is
 * recognised (a SENT entry without an outcome) and refused. Nothing here is secret: no key, no answer text.
 */
public final class ExperimentLedger {

    public enum State { SENT, OK, FAILED }

    /** One attempted request. {@code max} is what it may have cost; {@code min} what it certainly cost. */
    public record Entry(String id, int phase, State state, int worst, int min, int max, int returned, int outOfCircle,
            String note, long elapsedMillis) {
    }

    private static final JsonMapper JSON = JsonMapper.builder().build();
    static final String FILE = "ledger.json";

    private final Path file;
    private final ObjectNode root;

    private ExperimentLedger(Path file, ObjectNode root) {
        this.file = file;
        this.root = root;
    }

    /** Opens the ledger of a directory, creating it on the first use. A ledger of another matrix is refused. */
    public static ExperimentLedger open(Path dir, String matrixHash, String centresDigest, String now) throws IOException {
        Path file = dir.resolve(FILE);
        if (Files.exists(file)) {
            ObjectNode root = (ObjectNode) JSON.readTree(Files.readString(file, StandardCharsets.UTF_8));
            if (!matrixHash.equals(root.path("matrixHash").asString())) {
                throw new IllegalArgumentException("REFUSED: the ledger belongs to a different experiment matrix.");
            }
            if (!centresDigest.equals(root.path("centresDigest").asString())) {
                throw new IllegalArgumentException("REFUSED: the saved destination resolution changed since the first phase.");
            }
            return new ExperimentLedger(file, root);
        }
        ObjectNode root = JSON.createObjectNode();
        root.put("matrixHash", matrixHash).put("centresDigest", centresDigest).put("createdAt", now);
        root.put("status", "ACTIVE").put("stopReason", "");
        root.putArray("entries");
        root.putObject("phases");
        ExperimentLedger ledger = new ExperimentLedger(file, root);
        ledger.save();
        return ledger;
    }

    /** Reads an existing ledger only (status, offline evaluation); null when there is none. */
    public static ExperimentLedger read(Path dir) throws IOException {
        Path file = dir.resolve(FILE);
        return Files.exists(file) ? new ExperimentLedger(file,
                (ObjectNode) JSON.readTree(Files.readString(file, StandardCharsets.UTF_8))) : null;
    }

    public boolean stopped() {
        return "STOPPED".equals(root.path("status").asString());
    }

    public String stopReason() {
        return root.path("stopReason").asString();
    }

    public void stop(String reason) throws IOException {
        root.put("status", "STOPPED").put("stopReason", reason);
        save();
    }

    public List<Entry> entries() {
        List<Entry> out = new ArrayList<>();
        for (JsonNode e : root.get("entries")) {
            out.add(new Entry(e.get("id").asString(), e.get("phase").asInt(), State.valueOf(e.get("state").asString()),
                    e.get("worst").asInt(), e.get("min").asInt(), e.get("max").asInt(), e.get("returned").asInt(),
                    e.get("outOfCircle").asInt(), e.get("note").asString(), e.path("elapsedMillis").asLong(-1)));
        }
        return out;
    }

    public boolean attempted(String id) {
        return entries().stream().anyMatch(e -> e.id().equals(id));
    }

    public boolean inFlight() {
        return entries().stream().anyMatch(e -> e.state() == State.SENT);
    }

    /** The most the attempted requests may have cost so far. */
    public int creditsMax() {
        return entries().stream().mapToInt(Entry::max).sum();
    }

    public int creditsMin() {
        return entries().stream().mapToInt(Entry::min).sum();
    }

    public int creditsMax(int phase) {
        return entries().stream().filter(e -> e.phase() == phase).mapToInt(Entry::max).sum();
    }

    public int creditsMin(int phase) {
        return entries().stream().filter(e -> e.phase() == phase).mapToInt(Entry::min).sum();
    }

    /** Recorded BEFORE the request is sent, at its worst case. */
    public void sent(String id, int phase, int worst) throws IOException {
        ObjectNode entry = ((ArrayNode) root.get("entries")).addObject();
        entry.put("id", id).put("phase", phase).put("state", State.SENT.name()).put("worst", worst).put("min", 0)
                .put("max", worst).put("returned", 0).put("outOfCircle", 0).put("note", "");
        save();
    }

    public void outcome(String id, State state, int min, int max, int returned, int outOfCircle, String note)
            throws IOException {
        outcome(id, state, min, max, returned, outOfCircle, note, -1);
    }

    /** {@code elapsedMillis} is measured with a monotonic clock around the request (also when it failed); -1 = unknown. */
    public void outcome(String id, State state, int min, int max, int returned, int outOfCircle, String note,
            long elapsedMillis) throws IOException {
        for (JsonNode node : root.get("entries")) {
            if (node.get("id").asString().equals(id)) {
                ((ObjectNode) node).put("state", state.name()).put("min", min).put("max", max).put("returned", returned)
                        .put("outOfCircle", outOfCircle).put("note", note).put("elapsedMillis", elapsedMillis);
                save();
                return;
            }
        }
        throw new IllegalStateException("Unknown request " + id);
    }

    /** How many controlled recoveries were authorised and used (at most one is ever allowed). */
    public int recoveries() {
        return root.has("recoveries") ? root.get("recoveries").size() : 0;
    }

    /**
     * Controlled recovery after a transport timeout: the original stop is APPENDED to {@code stopHistory} (never erased),
     * the experiment becomes active again, and the fresh and original dashboard readings are recorded. Nothing else of
     * the ledger changes: entries, hashes and the original timeout stay as they were.
     */
    public void recover(String timedOutId, int freshRemaining, String freshReadAt, int originalRemaining,
            String originalReadAt, String at, String replacementId, int worst) throws IOException {
        if (!root.has("stopHistory")) {
            root.putArray("stopHistory");
        }
        if (!root.has("recoveries")) {
            root.putArray("recoveries");
        }
        ((ArrayNode) root.get("stopHistory")).addObject().put("reason", stopReason()).put("recoveredAt", at);
        ((ArrayNode) root.get("recoveries")).addObject().put("timedOutId", timedOutId).put("freshRemaining", freshRemaining)
                .put("freshReadAt", freshReadAt).put("originalRemaining", originalRemaining)
                .put("originalReadAt", originalReadAt).put("at", at);
        root.put("status", "ACTIVE").put("stopReason", "");
        // The replacement is recorded as SENT in the SAME atomic write as the recovery: a crash right after it leaves an
        // in-flight request (refused, evaluated offline), never an ACTIVE ledger with the one recovery spent and no trace.
        ((ArrayNode) root.get("entries")).addObject().put("id", replacementId).put("phase", 1)
                .put("state", State.SENT.name()).put("worst", worst).put("min", 0).put("max", worst).put("returned", 0)
                .put("outOfCircle", 0).put("note", "");
        save();
    }

    /** The stops that were lifted by a recovery, oldest first (reasons only). */
    public List<String> stopHistory() {
        List<String> reasons = new ArrayList<>();
        if (root.has("stopHistory")) {
            root.get("stopHistory").forEach(n -> reasons.add(n.path("reason").asString()));
        }
        return reasons;
    }

    public String createdAt() {
        return root.path("createdAt").asString();
    }

    private ObjectNode phase(int phase) {
        ObjectNode phases = (ObjectNode) root.get("phases");
        return phases.has(String.valueOf(phase)) ? (ObjectNode) phases.get(String.valueOf(phase))
                : phases.putObject(String.valueOf(phase));
    }

    public boolean executed(int phase) {
        return root.get("phases").path(String.valueOf(phase)).path("executed").asBoolean(false);
    }

    public boolean confirmed(int phase) {
        return root.get("phases").path(String.valueOf(phase)).path("confirmed").asBoolean(false);
    }

    public void markExecuted(int phase, int measuredRemaining, String readAt) throws IOException {
        phase(phase).put("executed", true).put("measuredRemaining", measuredRemaining).put("readAt", readAt);
        save();
    }

    public int measuredRemaining(int phase) {
        return root.get("phases").path(String.valueOf(phase)).path("measuredRemaining").asInt(-1);
    }

    public String readAt(int phase) {
        return root.get("phases").path(String.valueOf(phase)).path("readAt").asString("");
    }

    public void markConfirmed(int phase, int usedBefore, int usedAfter) throws IOException {
        phase(phase).put("confirmed", true).put("usedBefore", usedBefore).put("usedAfter", usedAfter)
                .put("delta", usedAfter - usedBefore);
        save();
    }

    public int confirmedDelta(int phase) {
        return root.get("phases").path(String.valueOf(phase)).path("delta").asInt(0);
    }

    /** Atomic: a crash leaves the old file or the new one, never half of one. */
    private void save() throws IOException {
        Path tmp = file.resolveSibling(FILE + ".tmp");
        Files.writeString(tmp, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(root), StandardCharsets.UTF_8);
        Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
