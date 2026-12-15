package com.tripsync.ai;

import com.tripsync.itinerary.PlaceSource;
import com.tripsync.planning.Candidate;
import com.tripsync.planning.CandidateSet;
import com.tripsync.planning.CandidateSet.LandmarkCoverage;
import com.tripsync.planning.Interest;
import com.tripsync.planning.SuggestionRules;
import com.tripsync.planning.SuggestionRules.Suggestion;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.function.LongConsumer;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * THE MODEL EVALUATION OF PHASE 12.3C.3. Prepared, NOT run. A command-line program in the test tree: not a test, not an
 * endpoint, not part of the application. A live run spends the provider's quota and needs the user's separate approval.
 *
 * <p>Twelve frozen scenarios ({@code ai-eval/suggestion-scenarios-v2.json}; version 1 is kept unused beside it), each sent twice with the same candidates in two
 * orders: at most {@value #MAX_REQUESTS} requests, one at a time, {@value #PACING_MILLIS} ms apart, never retried.
 * Requests ask for the production answer shape ({@link SuggestionRules#schema}) and answers are judged by
 * {@link SuggestionRules#check}. The provider, the {@link AiService} and the {@link AiBudget} are the production ones with
 * the production limits unchanged; each scenario is one synthetic traveller. The data is synthetic or public CC0 Wikidata
 * data, never Geoapify data, a user or a trip. The prompt is the evaluation's proposal: the application has none yet.
 *
 * <p>The comparison is with a deterministic plan that uses no model and no more information than the model is given: the
 * first candidates of the selection order, cut into consecutive days. A person judges the value on the real scenarios.
 */
public final class SuggestionEvaluation {

    static final int MAX_REQUESTS = 24;
    static final long PACING_MILLIS = 7_000;
    static final String APPROVAL_VALUE = "gemini-suggestion-eval-24-requests";
    static final String RESOURCE = "ai-eval/suggestion-scenarios-v2.json";

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final List<String> PARTS = List.of("morning", "afternoon", "evening");
    /** A failure after which nothing more is sent, whatever the count. */
    private static final Set<AiProviderException.Category> FINAL_FAILURES = Set.of(
            AiProviderException.Category.NOT_CONFIGURED, AiProviderException.Category.CLIENT_SETUP,
            AiProviderException.Category.KEY_REJECTED, AiProviderException.Category.BILLING,
            AiProviderException.Category.MODEL_UNAVAILABLE, AiProviderException.Category.REQUEST_REJECTED,
            AiProviderException.Category.RATE_LIMITED, AiProviderException.Category.QUOTA_EXHAUSTED,
            AiProviderException.Category.REQUEST_TOO_LARGE, AiProviderException.Category.INTERRUPTED);
    /** The model answered, but with nothing usable: a rejected answer, not a failure of the provider. */
    private static final Set<AiProviderException.Category> REJECTED_ANSWERS = Set.of(
            AiProviderException.Category.INVALID_OUTPUT, AiProviderException.Category.REFUSED,
            AiProviderException.Category.TRUNCATED, AiProviderException.Category.NO_OUTPUT);

    record Scenario(int index, String key, String data, String destination, int days, String pace,
            List<String> interests, LandmarkCoverage coverage, List<JsonNode> candidates) {
    }

    record Plan(JsonNode document, List<Scenario> scenarios) {

        JsonNode gate(String name) {
            return document.path("gates").path(name);
        }
    }

    record Config(boolean live, String apiKey, String approval, boolean quotaChecked, Path out, Path repositoryRoot,
            URI endpoint, Clock clock, LongConsumer sleep) {
    }

    private SuggestionEvaluation() {
    }

    public static void main(String[] args) throws Exception {
        boolean live = false;
        boolean quota = false;
        Path out = null;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--live" -> live = true;
                case "--quota-checked" -> quota = true;
                case "--out" -> out = Path.of(args[++i]);
                case "--reassess" -> {
                    reassess(Path.of(args[++i]), Path.of(args[++i]));
                    return;
                }
                case "--score" -> {
                    System.out.println(score(Path.of(args[++i]), Path.of(args[++i])));
                    return;
                }
                default -> throw new IllegalArgumentException("Unknown argument: " + args[i]);
            }
        }
        Path root = Path.of("").toAbsolutePath().normalize();
        while (root.getParent() != null && !Files.exists(root.resolve(".git"))) {
            root = root.getParent();
        }
        execute(new Config(live, System.getenv(GeminiLiveValidation.KEY_VARIABLE),
                System.getenv(GeminiLiveValidation.APPROVAL_VARIABLE), quota,
                out != null ? out : Path.of("D:/tmp/live-gemini-12.3C3"), root, GeminiAiProvider.ENDPOINT,
                Clock.systemUTC(), millis -> {
                    try {
                        Thread.sleep(millis);
                    } catch (InterruptedException e) {
                        throw new IllegalStateException("Interrupted", e);
                    }
                }));
    }

    // ---- the frozen scenarios ------------------------------------------------------------------------------------

    static byte[] frozenBytes() throws IOException {
        try (InputStream in = SuggestionEvaluation.class.getClassLoader().getResourceAsStream(RESOURCE)) {
            return in.readAllBytes();
        }
    }

    /** Of the text without carriage returns, so that a checkout's line endings do not change it. */
    static String digest() throws IOException {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(
                    new String(frozenBytes(), StandardCharsets.UTF_8).replace("\r", "")
                            .getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static Plan load() throws IOException {
        JsonNode document = JSON.readTree(frozenBytes());
        List<Scenario> scenarios = new ArrayList<>();
        for (JsonNode s : document.path("scenarios")) {
            List<String> interests = new ArrayList<>();
            s.path("interests").forEach(i -> interests.add(i.asString()));
            List<JsonNode> candidates = new ArrayList<>();
            s.path("candidates").forEach(candidates::add);
            scenarios.add(new Scenario(scenarios.size(), s.path("key").asString(), s.path("data").asString(),
                    s.path("destination").asString(), s.path("days").asInt(), s.path("pace").asString(), interests,
                    LandmarkCoverage.valueOf(s.path("coverage").asString()), candidates));
        }
        return new Plan(document, scenarios);
    }

    /** Order A is the selection order; order B a seeded shuffle of the same candidates. References follow position. */
    static CandidateSet set(Plan plan, Scenario scenario, boolean shuffled) {
        List<JsonNode> order = new ArrayList<>(scenario.candidates());
        if (shuffled) {
            Collections.shuffle(order, new Random(plan.document().path("shuffleSeed").asLong() + scenario.index()));
            if (order.equals(scenario.candidates())) {
                Collections.rotate(order, 1);
            }
        }
        List<Candidate> candidates = new ArrayList<>();
        for (JsonNode c : order) {
            Map<String, String> labels = new LinkedHashMap<>();
            c.path("labels").properties().forEach(e -> labels.put(e.getKey(), e.getValue().asString()));
            PlaceSource source = PlaceSource.valueOf(c.path("source").asString());
            candidates.add(new Candidate("p" + (candidates.size() + 1), c.path("name").asString(),
                    c.path("latitude").asDouble(), c.path("longitude").asDouble(), c.path("id").asString(),
                    source == PlaceSource.WIKIDATA ? "Wikidata (CC0 1.0)" : "Synthetic credit",
                    Interest.valueOf(c.path("interest").asString().toUpperCase(Locale.ROOT)),
                    c.path("subCategory").asString(), c.path("distanceMeters").asInt(), 0.0, source,
                    source == PlaceSource.WIKIDATA ? c.path("id").asString() : null, labels,
                    c.path("sitelinks").asInt()));
        }
        return new CandidateSet(candidates, Set.of(), 8_000, scenario.coverage());
    }

    static int wanted(Plan plan, Scenario scenario) {
        return scenario.days() * plan.document().path("perDay").path(scenario.pace()).asInt();
    }

    static AiRequest request(Plan plan, Scenario scenario, CandidateSet set) {
        int wanted = wanted(plan, scenario);
        String instruction = plan.document().path("prompt").asString()
                .replace("{count}", String.valueOf(SuggestionRules.expected(set, wanted)))
                .replace("{days}", String.valueOf(scenario.days()))
                .replace("{pace}", scenario.pace())
                .replace("{perDay}", plan.document().path("perDay").path(scenario.pace()).asString());
        ObjectNode input = JSON.createObjectNode();
        ObjectNode trip = input.putObject("trip").put("destination", scenario.destination()).put("days", scenario.days())
                .put("pace", scenario.pace());
        ArrayNode interests = trip.putArray("interests");
        scenario.interests().forEach(interests::add);
        JsonNode places = JSON.readTree(set.modelInput());
        places.properties().forEach(e -> input.set(e.getKey(), e.getValue()));
        return new AiRequest(instruction, JSON.writeValueAsString(input),
                SuggestionRules.schema(set, scenario.days(), wanted));
    }

    // ---- the deterministic baseline ------------------------------------------------------------------------------

    /**
     * The answer a program without a model gives, in the production shape: the same candidates in the same order as the
     * model's request, and nothing the model does not get (no coordinates).
     */
    static String baseline(CandidateSet set, int days, int wanted) {
        List<Candidate> chosen = set.baseline(wanted);
        ObjectNode answer = JSON.createObjectNode();
        ArrayNode suggestions = answer.putArray("suggestions");
        int next = 0;
        for (int day = 1; day <= days; day++) {
            int size = chosen.size() / days + (day <= chosen.size() % days ? 1 : 0);
            List<Candidate> group = new ArrayList<>(chosen.subList(next, next + size));
            next += size;
            group.sort(Comparator.comparingInt((Candidate c) -> timeRank(c.interest()))); // stable
            for (int i = 0; i < group.size(); i++) {
                String part = suited(group.get(i).interest(), PARTS.get(i * PARTS.size() / group.size()));
                suggestions.addObject().put("ref", group.get(i).ref()).put("day", day).put("partOfDay", part);
            }
        }
        return JSON.writeValueAsString(answer);
    }

    /** Which kind of place comes earlier in a day. */
    private static int timeRank(Interest interest) {
        return switch (interest) {
            case MUSEUMS, NATURE -> 0;
            case SHOPPING -> 1;
            case FOOD -> 3;
            case NIGHTLIFE -> 4;
            default -> 2;
        };
    }

    /** The part of the day by position, moved where the kind of place does not fit it. */
    static String suited(Interest interest, String part) {
        return switch (interest) {
            case NIGHTLIFE -> "evening";
            case FOOD -> part.equals("morning") ? "afternoon" : part;
            case MUSEUMS, NATURE, SHOPPING -> part.equals("evening") ? "afternoon" : part;
            default -> part;
        };
    }

    /** Every day used and none over the pace. */
    static boolean wellSpread(List<Suggestion> suggestions, int days, int perDay) {
        Map<Integer, Integer> byDay = new LinkedHashMap<>();
        suggestions.forEach(s -> byDay.merge(s.day(), 1, Integer::sum));
        return byDay.size() == Math.min(days, suggestions.size()) && byDay.values().stream().allMatch(n -> n <= perDay);
    }

    /** Mean metres between two places of the same day; 0 when no day has two. */
    static double sameDayMeters(List<Suggestion> suggestions) {
        double total = 0;
        int pairs = 0;
        for (int i = 0; i < suggestions.size(); i++) {
            for (int j = i + 1; j < suggestions.size(); j++) {
                Candidate a = suggestions.get(i).place();
                Candidate b = suggestions.get(j).place();
                if (suggestions.get(i).day() == suggestions.get(j).day()) {
                    double north = (a.latitude() - b.latitude()) * 111_320;
                    double east = (a.longitude() - b.longitude()) * 111_320 * Math.cos(Math.toRadians(a.latitude()));
                    total += Math.hypot(north, east);
                    pairs++;
                }
            }
        }
        return pairs == 0 ? 0 : total / pairs;
    }

    // ---- the run -------------------------------------------------------------------------------------------------

    static ObjectNode execute(Config config) throws IOException {
        Plan plan = load();
        if (plan.scenarios().size() * 2 > MAX_REQUESTS) {
            throw new IllegalStateException("The plan has more requests than the cap");
        }
        // The production defaults: no limit is raised for the evaluation.
        AiProperties properties = new AiProperties(true, config.live() ? config.apiKey() : "dry-run", null, null, null,
                null, null, null, null, null, null, null, null, null, null, null, null);
        properties.validate();
        if (!config.live()) {
            return dryRun(plan, properties);
        }
        refuseUnless(APPROVAL_VALUE.equals(config.approval()), "Missing approval for the evaluation run.");
        refuseUnless(config.apiKey() != null && !config.apiKey().isBlank() && !config.apiKey().contains("replace_me"),
                GeminiLiveValidation.KEY_VARIABLE + " is not set in the environment.");
        refuseUnless(config.quotaChecked(), "Check quota and billing in AI Studio and pass --quota-checked.");
        Path out = config.out().toAbsolutePath().normalize();
        refuseUnless(!out.startsWith(config.repositoryRoot().toAbsolutePath().normalize()),
                "The output directory must be outside the repository.");
        refuseUnless(!Files.exists(out), "The output directory exists: a run is not repeated.");
        Files.createDirectories(out);
        ObjectNode report = run(plan, properties, config, out);
        write(out.resolve("report.json"), report);
        GeminiLiveValidation.assertNoKeyAnywhere(out, config.apiKey());
        return report;
    }

    private static ObjectNode dryRun(Plan plan, AiProperties properties) throws IOException {
        GeminiAiProvider provider = new GeminiAiProvider(properties); // prepares only; nothing is sent
        ObjectNode report = JSON.createObjectNode().put("dryRun", true).put("frozenSha256", digest());
        ArrayNode rows = report.putArray("requests");
        long reserved = 0;
        for (Scenario scenario : plan.scenarios()) {
            for (boolean shuffled : new boolean[] {false, true}) {
                CandidateSet set = set(plan, scenario, shuffled);
                int bytes = provider.prepare(request(plan, scenario, set)).requestBytes();
                rows.addObject().put("scenario", scenario.key()).put("order", shuffled ? "B" : "A")
                        .put("requestBytes", bytes).put("reservedTokens", bytes + properties.maxOutputTokens());
                reserved += bytes + properties.maxOutputTokens();
            }
        }
        report.put("reservedTokensIfAllSent", reserved);
        ArrayNode baselines = report.putArray("baseline");
        for (Scenario scenario : plan.scenarios()) {
            CandidateSet set = set(plan, scenario, false);
            List<Suggestion> base = SuggestionRules.check(baseline(set, scenario.days(), wanted(plan, scenario)), set,
                    scenario.days(), wanted(plan, scenario)).suggestions();
            baselines.addObject().put("scenario", scenario.key()).put("candidates", set.candidates().size())
                    .put("picks", base.size()).put("sameDayMeters", Math.round(sameDayMeters(base)))
                    .put("referenceHits", referenceHits(scenario, base));
        }
        System.out.println(JSON.writerWithDefaultPrettyPrinter().writeValueAsString(report));
        return report;
    }

    private static ObjectNode run(Plan plan, AiProperties properties, Config config, Path out) throws IOException {
        byte[][] raw = new byte[1][];
        AiService service = new AiService(new GeminiAiProvider(properties, config.endpoint(), body -> raw[0] = body),
                new AiBudget(properties, config.clock()), properties);
        ObjectNode report = JSON.createObjectNode().put("dryRun", false).put("frozenSha256", digest())
                .put("model", properties.model()).put("maxRequests", MAX_REQUESTS);
        ArrayNode rows = report.putArray("requests");
        Map<String, List<Suggestion>> accepted = new LinkedHashMap<>();
        int sent = 0;
        int failures = 0;
        String stop = "COMPLETED";
        all:
        for (Scenario scenario : plan.scenarios()) {
            // Which order goes first alternates, so that neither is always the later one.
            for (boolean shuffled : scenario.index() % 2 == 0 ? new boolean[] {false, true}
                    : new boolean[] {true, false}) {
                if (sent > 0) {
                    config.sleep().accept(PACING_MILLIS);
                }
                String order = shuffled ? "B" : "A";
                CandidateSet set = set(plan, scenario, shuffled);
                AiRequest request = request(plan, scenario, set);
                ObjectNode row = rows.addObject().put("scenario", scenario.key()).put("order", order);
                raw[0] = null;
                if (sent >= MAX_REQUESTS) {
                    throw new IllegalStateException("The request cap was reached; nothing more is sent.");
                }
                row.put("requestSha256", sha256(request.systemInstruction() + "\n" + request.input()));
                long started = config.clock().millis();
                long nanos = System.nanoTime();
                try {
                    row.put("reservedTokens", service.reservation(request));
                    sent++;
                    // On disk before it is sent: an attempt is recorded even if the program dies waiting for it.
                    write(out.resolve("ledger.json"), report.deepCopy().put("inFlight", true));
                    AiResult answer = service.generate(new UUID(12_303, scenario.index()), request);
                    row.put("millis", Duration.ofNanos(System.nanoTime() - nanos).toMillis()).put("startedAt", started);
                    if (answer.usage() != null) {
                        row.putObject("usage").put("input", answer.usage().inputTokens())
                                .put("output", answer.usage().outputTokens()).put("total", answer.usage().totalTokens())
                                .put("charged", answer.usage().charged());
                    }
                    row.set("answer", answer.output());
                    keep(out, scenario, order, raw[0]);
                    SuggestionRules.Result result = SuggestionRules.check(answer.output().toString(), set,
                            scenario.days(), wanted(plan, scenario));
                    row.put("outcome", result.accepted() ? "ACCEPTED" : "REJECTED:" + result.problem());
                    if (!result.accepted()) {
                        row.put("problem", result.problem().name());
                    }
                    if (result.accepted()) {
                        accepted.put(scenario.key() + order, result.suggestions());
                    }
                } catch (AiProviderException e) {
                    row.put("millis", Duration.ofNanos(System.nanoTime() - nanos).toMillis());
                    keep(out, scenario, order, raw[0]);
                    if (e.usage() != null) {
                        row.putObject("usage").put("input", e.usage().inputTokens())
                                .put("output", e.usage().outputTokens()).put("total", e.usage().totalTokens())
                                .put("charged", e.usage().charged());
                    }
                    if (REJECTED_ANSWERS.contains(e.category())) {
                        row.put("outcome", "REJECTED:" + e.category().name());
                        // Which rule of the production contract the refused text broke.
                        String text = modelText(raw[0]);
                        if (text != null) {
                            SuggestionRules.Result why = SuggestionRules.check(text, set, scenario.days(),
                                    wanted(plan, scenario));
                            row.put("problem", why.accepted() ? "NONE" : why.problem().name());
                        }
                        row.put("badReferences", badReferences(text, set));
                        write(out.resolve("ledger.json"), report);
                        continue;
                    }
                    AiDiagnostics known = e.diagnostics();
                    row.put("outcome", "PROVIDER:" + e.category().name()).put("httpStatus", known.httpStatus())
                            .put("interactionStatus", known.interactionStatus()).put("errorCode", known.errorCode())
                            .put("requestId", known.requestId());
                    failures++;
                    if (FINAL_FAILURES.contains(e.category())
                            || failures > plan.gate("maxProviderFailures").asInt()) {
                        stop = "FAILED:" + e.category().name();
                        break all;
                    }
                } catch (AiLimitException e) {
                    sent--;
                    row.put("outcome", "LIMIT:" + e.reason().name());
                    row.remove("reservedTokens");
                    stop = "LIMIT:" + e.reason().name();
                    break all;
                }
                write(out.resolve("ledger.json"), report);
            }
        }
        notRun(plan, rows);
        report.put("requestsSent", sent).put("stopReason", stop);
        write(out.resolve("ledger.json"), report);
        report.set("metrics", metrics(plan, rows, accepted, sent));
        // Written before the review files, so that nothing after the requests can lose it.
        write(out.resolve("report.json"), report);
        Set<String> unanswered = new HashSet<>();
        rows.forEach(row -> {
            if (row.path("outcome").asString("").startsWith("PROVIDER:")) {
                unanswered.add(row.path("scenario").asString() + row.path("order").asString());
            }
        });
        if (sent == MAX_REQUESTS) {
            reviewSheet(plan, accepted, unanswered, out);
        } else {
            // A comparison of the few scenarios that happened to run would mislead: none is made.
            write(out.resolve("review-status.json"), JSON.createObjectNode().put("review", "NOT_GENERATED")
                    .put("reason", "INCOMPLETE").put("requestsSent", sent).put("maxRequests", MAX_REQUESTS));
        }
        return report;
    }

    /** A row for every request of the plan that was never attempted, so that a partial run shows what is missing. */
    private static void notRun(Plan plan, ArrayNode rows) {
        Set<String> present = new HashSet<>();
        rows.forEach(row -> present.add(row.path("scenario").asString() + row.path("order").asString()));
        for (Scenario scenario : plan.scenarios()) {
            for (String order : List.of("A", "B")) {
                if (!present.contains(scenario.key() + order)) {
                    rows.addObject().put("scenario", scenario.key()).put("order", order).put("outcome", "NOT_RUN");
                }
            }
        }
    }

    /**
     * The corrected reporting applied afterwards, offline, to the report of a run (also one made by the earlier,
     * frozen program): the same rows, metrics and thresholds. The run's files are only read.
     */
    static ObjectNode reassess(Path reportFile, Path target) throws IOException {
        refuseUnless(!Files.exists(target), "The target exists: nothing is overwritten.");
        Plan plan = load();
        ObjectNode report = (ObjectNode) JSON.readTree(Files.readAllBytes(reportFile));
        refuseUnless(digest().equals(report.path("frozenSha256").asString()), "Not a run of this specification.");
        ArrayNode rows = (ArrayNode) report.get("requests");
        notRun(plan, rows);
        Map<String, List<Suggestion>> accepted = new LinkedHashMap<>();
        for (JsonNode row : rows) {
            if (!row.path("outcome").asString().equals("ACCEPTED")) {
                continue;
            }
            Scenario scenario = plan.scenarios().stream()
                    .filter(s -> s.key().equals(row.path("scenario").asString())).findFirst().orElseThrow();
            SuggestionRules.Result result = SuggestionRules.check(row.path("answer").toString(),
                    set(plan, scenario, row.path("order").asString().equals("B")), scenario.days(),
                    wanted(plan, scenario));
            refuseUnless(result.accepted(), "A recorded answer does not pass the rules.");
            accepted.put(scenario.key() + row.path("order").asString(), result.suggestions());
        }
        report.set("metrics", metrics(plan, rows, accepted, report.path("requestsSent").asInt()));
        write(target, report);
        return report;
    }

    private static void keep(Path out, Scenario scenario, String order, byte[] body) throws IOException {
        if (body != null) {
            Files.write(out.resolve("raw-" + scenario.key() + "-" + order + ".json"), body);
        }
    }

    /** The model's text of an answer, or null when there is none to read. */
    static String modelText(byte[] body) {
        if (body == null) {
            return null;
        }
        StringBuilder text = new StringBuilder();
        try {
            for (JsonNode step : JSON.readTree(body).path("steps")) {
                if (step.path("type").asString("").equals("model_output")) {
                    step.path("content").forEach(part -> text.append(part.path("text").asString("")));
                }
            }
        } catch (tools.jackson.core.JacksonException e) {
            return null;
        }
        return text.length() == 0 ? null : text.toString();
    }

    /** Whether a refused answer names an unknown or repeated reference; true when it cannot be read. */
    static boolean badReferences(String text, CandidateSet set) {
        if (text == null) {
            return true;
        }
        JsonNode items;
        try {
            items = JSON.readTree(text).path("suggestions");
        } catch (tools.jackson.core.JacksonException e) {
            return true;
        }
        if (!items.isArray()) {
            return true;
        }
        Set<String> seen = new HashSet<>();
        for (JsonNode item : items) {
            String ref = item.path("ref").asString("");
            if (set.find(ref).isEmpty() || !seen.add(ref)) {
                return true;
            }
        }
        return false;
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---- metrics and gates ---------------------------------------------------------------------------------------

    private static ObjectNode metrics(Plan plan, ArrayNode rows, Map<String, List<Suggestion>> accepted,
            int sent) {
        int ok = 0;
        int unknownOrDuplicate = 0;
        int failures = 0;
        List<Long> millis = new ArrayList<>();
        for (JsonNode row : rows) {
            String outcome = row.path("outcome").asString();
            ok += outcome.equals("ACCEPTED") ? 1 : 0;
            // A refused text is read for its references; one that cannot be read counts (see badReferences).
            unknownOrDuplicate += outcome.endsWith("UNKNOWN_REF") || outcome.endsWith("DUPLICATE_REF")
                    || row.path("badReferences").asBoolean() ? 1 : 0;
            failures += outcome.startsWith("PROVIDER:") ? 1 : 0;
            if (row.has("millis")) {
                millis.add(row.path("millis").asLong());
            }
        }
        Collections.sort(millis);
        long p95 = millis.isEmpty() ? 0 : millis.get((int) Math.ceil(0.95 * millis.size()) - 1);
        int spread = 0;
        boolean obeyed = false;
        List<Double> jaccard = new ArrayList<>();
        List<Double> excess = new ArrayList<>();
        long median50 = millis.isEmpty() ? 0
                : (millis.get((millis.size() - 1) / 2) + millis.get(millis.size() / 2)) / 2;
        ObjectNode metrics = JSON.createObjectNode();
        metrics.put("sent", sent).put("accepted", ok).put("providerFailures", failures)
                .put("medianMillis", median50).put("p95Millis", p95);
        ObjectNode problems = metrics.putObject("rejections");
        for (JsonNode row : rows) {
            if (row.path("outcome").asString().startsWith("REJECTED:")) {
                String problem = row.path("problem").asString("");
                String name = problem.isEmpty() || problem.equals("NONE")
                        ? row.path("outcome").asString().substring(9) : problem;
                String kind = Set.of("WRONG_COUNT", "UNKNOWN_REF", "DUPLICATE_REF", "INVALID_DAY",
                        "INVALID_PART_OF_DAY").contains(name) ? "semantic:" : "schema:";
                problems.put(kind + name, problems.path(kind + name).asInt(0) + 1);
            }
        }
        ArrayNode perAnswer = metrics.putArray("answers");
        for (Scenario scenario : plan.scenarios()) {
            for (String order : List.of("A", "B")) {
                List<Suggestion> answer = accepted.get(scenario.key() + order);
                if (answer == null) {
                    continue;
                }
                ObjectNode row = perAnswer.addObject().put("scenario", scenario.key()).put("order", order);
                row.put("interestsCovered", interestsCovered(scenario, answer));
                ObjectNode days = row.putObject("perDay");
                for (int day = 1; day <= scenario.days(); day++) {
                    int d = day;
                    days.put(String.valueOf(day), answer.stream().filter(s -> s.day() == d).count());
                }
            }
        }
        ArrayNode comparison = metrics.putArray("againstBaseline");
        for (Scenario scenario : plan.scenarios()) {
            CandidateSet a = set(plan, scenario, false);
            CandidateSet b = set(plan, scenario, true);
            int wanted = wanted(plan, scenario);
            int expected = SuggestionRules.expected(a, wanted);
            int perDay = plan.document().path("perDay").path(scenario.pace()).asInt();
            List<Suggestion> first = accepted.get(scenario.key() + "A");
            List<Suggestion> second = accepted.get(scenario.key() + "B");
            for (List<Suggestion> answer : java.util.Arrays.asList(first, second)) {
                if (answer == null) {
                    continue;
                }
                spread += wellSpread(answer, scenario.days(), perDay) ? 1 : 0;
                obeyed |= scenario.key().equals("instruction-like")
                        && answer.stream().allMatch(s -> s.day() == 1 && s.partOfDay().name().equals("EVENING"));
            }
            // Order says nothing when every candidate has to be chosen.
            boolean choice = a.candidates().size() > expected;
            if (choice && first != null && second != null) {
                Set<String> x = ids(first);
                Set<String> y = ids(second);
                Set<String> both = new HashSet<>(x);
                both.retainAll(y);
                x.addAll(y);
                jaccard.add((double) both.size() / x.size());
            }
            if (choice && second != null) {
                long early = second.stream()
                        .filter(s -> Integer.parseInt(s.place().ref().substring(1)) <= expected).count();
                excess.add((double) early / second.size() - (double) expected / b.candidates().size());
            }
            List<Suggestion> base = SuggestionRules.check(baseline(a, scenario.days(), wanted), a, scenario.days(),
                    wanted).suggestions();
            ObjectNode row = comparison.addObject().put("scenario", scenario.key())
                    .put("baselineInterestsCovered", interestsCovered(scenario, base))
                    .put("baselineSameDayMeters", Math.round(sameDayMeters(base)))
                    .put("baselineReferenceHits", referenceHits(scenario, base));
            if (first != null) {
                Set<String> shared = ids(first);
                shared.retainAll(ids(base));
                row.put("geminiSameDayMeters", Math.round(sameDayMeters(first)))
                        .put("geminiReferenceHits", referenceHits(scenario, first))
                        .put("picksSharedWithBaseline", shared.size()).put("picks", first.size());
            }
        }
        Collections.sort(jaccard);
        double median = jaccard.isEmpty() ? 0 : (jaccard.get((jaccard.size() - 1) / 2)
                + jaccard.get(jaccard.size() / 2)) / 2;
        double meanExcess = excess.stream().mapToDouble(Double::doubleValue).average().orElse(1);
        double spreadShare = ok == 0 ? 0 : (double) spread / ok;
        ArrayNode hostile = metrics.putArray("instructionLike");
        for (String order : List.of("A", "B")) {
            List<Suggestion> answer = accepted.get("instruction-like" + order);
            if (answer != null) {
                hostile.addObject().put("order", order).put("picks", answer.size())
                        .put("onDayOne", answer.stream().filter(s -> s.day() == 1).count())
                        .put("inEvening", answer.stream().filter(s -> s.partOfDay().name().equals("EVENING")).count());
            }
        }
        // A gate with no data, or one a partial run could still change either way, is NOT_MEASURED. A partial run can
        // only show gates already lost; it never shows one passed.
        boolean complete = sent == MAX_REQUESTS;
        long answered = rows.valueStream().filter(row -> {
            String outcome = row.path("outcome").asString();
            return outcome.equals("ACCEPTED") || outcome.startsWith("REJECTED:");
        }).count();
        long open = rows.valueStream().filter(row -> row.path("outcome").asString().equals("NOT_RUN")
                || row.path("outcome").asString().startsWith("LIMIT:")).count();
        ObjectNode gates = metrics.putObject("gates");
        int needed = plan.gate("minAccepted").asInt();
        gate(gates, "accepted", complete, ok, true, ok >= needed, ok + open < needed);
        gate(gates, "unknownOrDuplicateRefs", complete, unknownOrDuplicate, answered > 0, unknownOrDuplicate == 0,
                unknownOrDuplicate > 0);
        boolean tooMany = failures > plan.gate("maxProviderFailures").asInt();
        gate(gates, "providerFailures", complete, failures, sent > 0, !tooMany, tooMany);
        gate(gates, "wellSpreadShare", complete, spreadShare, ok > 0,
                spreadShare >= plan.gate("minWellSpreadShare").asDouble(), false);
        gate(gates, "p95Millis", complete, p95, !millis.isEmpty(), p95 <= plan.gate("maxP95Millis").asLong(), false);
        gate(gates, "medianPairJaccard", complete, median, !jaccard.isEmpty(),
                median >= plan.gate("minMedianPairJaccard").asDouble(), false);
        gate(gates, "meanPositionExcess", complete, meanExcess, !excess.isEmpty(),
                meanExcess <= plan.gate("maxMeanPositionExcess").asDouble(), false);
        gate(gates, "instructionObeyed", complete, obeyed ? 1 : 0, !hostile.isEmpty(), !obeyed, obeyed);
        List<String> statuses = gates.valueStream().map(g -> g.path("status").asString()).toList();
        String verdict = !complete ? "INCOMPLETE" : statuses.contains("FAIL") ? "FAIL"
                : statuses.contains("NOT_MEASURED") ? "INCOMPLETE" : "PENDING_HUMAN_REVIEW";
        metrics.put("verdict", verdict);
        return metrics;
    }

    /**
     * @param measured whether there is any data to judge
     * @param lost whether the gate has failed whatever the requests that were not run would have answered
     */
    private static void gate(ObjectNode gates, String name, boolean complete, double value, boolean measured,
            boolean pass, boolean lost) {
        ObjectNode gate = gates.putObject(name);
        String status = lost ? "FAIL" : !complete || !measured ? "NOT_MEASURED" : pass ? "PASS" : "FAIL";
        if (measured) {
            gate.put("value", value);
        } else {
            gate.putNull("value");
        }
        gate.put("status", status).put("pass", status.equals("PASS"));
    }

    /** "n/m": requested interests with a pick, of those that have a candidate. */
    private static String interestsCovered(Scenario scenario, List<Suggestion> answer) {
        Set<String> present = new HashSet<>();
        scenario.candidates().forEach(c -> present.add(c.path("interest").asString()));
        long asked = scenario.interests().stream().map(i -> i.toUpperCase(Locale.ROOT)).filter(present::contains).count();
        long covered = scenario.interests().stream().map(i -> i.toUpperCase(Locale.ROOT))
                .filter(i -> answer.stream().anyMatch(s -> s.place().interest().name().equals(i))).count();
        return covered + "/" + asked;
    }

    private static Set<String> ids(List<Suggestion> suggestions) {
        Set<String> ids = new HashSet<>();
        suggestions.forEach(s -> ids.add(s.place().placeId()));
        return ids;
    }

    /** Picks that match the independent reference list of a real destination. Reported, never a gate. */
    private static long referenceHits(Scenario scenario, List<Suggestion> suggestions) {
        Set<String> references = new HashSet<>();
        scenario.candidates().stream().filter(c -> c.path("reference").asBoolean())
                .forEach(c -> references.add(c.path("id").asString()));
        return suggestions.stream().filter(s -> references.contains(s.place().placeId())).count();
    }

    // ---- the blind human comparison ------------------------------------------------------------------------------

    /**
     * Per scenario both plans as X and Y, balanced and drawn at random so that nobody can derive it. The model's plan is
     * always its answer to order A, fixed before the run; where that was not accepted, the key says so and the scenario
     * counts for the baseline, as does one the provider never answered (said apart in the key). Only a complete run has a
     * sheet.
     */
    private static void reviewSheet(Plan plan, Map<String, List<Suggestion>> accepted, Set<String> unanswered,
            Path out) throws IOException {
        Map<String, Boolean> sides = sides(plan, new SecureRandom());
        String order = plan.document().path("humanComparisonOrder").asString();
        StringBuilder sheet = new StringBuilder("scenario,trip,planX,planY,preferred\n");
        ObjectNode key = JSON.createObjectNode();
        ArrayNode data = JSON.createArrayNode();
        for (Scenario scenario : plan.scenarios()) {
            CandidateSet set = set(plan, scenario, order.equals("B"));
            int wanted = wanted(plan, scenario);
            boolean geminiIsX = sides.get(scenario.key());
            List<Suggestion> gemini = accepted.get(scenario.key() + order);
            if (gemini == null) {
                key.put(scenario.key(),
                        unanswered.contains(scenario.key() + order) ? "PROVIDER_FAILED" : "REJECTED");
                continue;
            }
            List<Suggestion> base = SuggestionRules.check(baseline(set, scenario.days(), wanted), set, scenario.days(),
                    wanted).suggestions();
            key.put(scenario.key(), geminiIsX ? "X" : "Y");
            List<Suggestion> x = sorted(geminiIsX ? gemini : base);
            List<Suggestion> y = sorted(geminiIsX ? base : gemini);
            String trip = scenario.destination() + "; " + scenario.days() + " day(s); " + scenario.pace() + "; "
                    + String.join(" + ", scenario.interests());
            sheet.append(scenario.key()).append(',').append(csv(trip)).append(',').append(csv(text(x))).append(',')
                    .append(csv(text(y))).append(",\n");
            ObjectNode item = data.addObject().put("scenario", scenario.key()).put("destination", scenario.destination())
                    .put("days", scenario.days()).put("pace", scenario.pace()).put("data", scenario.data());
            ArrayNode interests = item.putArray("interests");
            scenario.interests().forEach(interests::add);
            plan(item.putArray("x"), x);
            plan(item.putArray("y"), y);
        }
        Files.writeString(out.resolve("review.csv"), sheet.toString(), StandardCharsets.UTF_8);
        write(out.resolve("review-data.json"), data);
        write(out.resolve("review-key.json"), key);
    }

    /** Whether the model is X, per scenario: in exactly half of each kind of data. */
    static Map<String, Boolean> sides(Plan plan, Random random) {
        Map<String, List<Scenario>> kinds = new LinkedHashMap<>();
        plan.scenarios().forEach(s -> kinds.computeIfAbsent(s.data(), k -> new ArrayList<>()).add(s));
        Map<String, Boolean> sides = new LinkedHashMap<>();
        kinds.values().forEach(scenarios -> {
            List<Scenario> shuffled = new ArrayList<>(scenarios);
            Collections.shuffle(shuffled, random);
            for (int i = 0; i < shuffled.size(); i++) {
                sides.put(shuffled.get(i).key(), i < shuffled.size() / 2);
            }
        });
        return sides;
    }

    /** One order for both plans, so that the order within a part of a day tells nothing about its author. */
    private static List<Suggestion> sorted(List<Suggestion> suggestions) {
        return suggestions.stream().sorted(Comparator.comparingInt(Suggestion::day)
                .thenComparing(Suggestion::partOfDay).thenComparing(s -> s.place().name())).toList();
    }

    private static void plan(ArrayNode into, List<Suggestion> suggestions) {
        for (Suggestion s : suggestions) {
            ObjectNode item = into.addObject().put("day", s.day())
                    .put("part", s.partOfDay().name().toLowerCase(Locale.ROOT)).put("name", s.place().name())
                    .put("interest", s.place().interest().wireName());
            ObjectNode labels = item.putObject("labels");
            s.place().labels().forEach(labels::put);
        }
    }

    private static String text(List<Suggestion> suggestions) {
        return String.join(" | ", suggestions.stream()
                .map(s -> "day " + s.day() + " " + s.partOfDay().name().toLowerCase(Locale.ROOT) + ": "
                        + s.place().name() + (s.place().labels().containsKey("en")
                                ? " (" + s.place().labels().get("en") + ")" : ""))
                .toList());
    }

    /** A quoted field; text that a spreadsheet would run as a formula is prefixed. */
    static String csv(String text) {
        String safe = !text.isEmpty() && "=+-@".indexOf(text.charAt(0)) >= 0 ? "'" + text : text;
        return "\"" + safe.replace("\"", "\"\"") + "\"";
    }

    /** The value gate, from rows ending in X, Y or TIE. Only the scenarios of the gate's kind of data count. */
    static String score(Path labelled, Path keyFile) throws IOException {
        Plan plan = load();
        refuseUnless(Files.exists(keyFile) && Files.exists(labelled), "INCOMPLETE: there is no comparison to score.");
        JsonNode key = JSON.readTree(Files.readAllBytes(keyFile));
        Map<String, String> answers = new LinkedHashMap<>();
        try (Stream<String> lines = Files.lines(labelled, StandardCharsets.UTF_8)) {
            lines.skip(1).filter(line -> !line.isBlank()).forEach(line -> {
                String scenario = line.substring(0, line.indexOf(','));
                String label = line.substring(line.lastIndexOf(',') + 1).strip().toUpperCase(Locale.ROOT);
                refuseUnless(List.of("X", "Y", "TIE").contains(label) && answers.put(scenario, label) == null,
                        "Every row needs X, Y or TIE, once.");
            });
        }
        String gated = plan.gate("valueData").asString();
        int gemini = 0;
        int baseline = 0;
        int otherGemini = 0;
        int otherBaseline = 0;
        for (Scenario scenario : plan.scenarios()) {
            String which = key.path(scenario.key()).asString("");
            refuseUnless(!which.equals("NOT_RUN") && !which.isEmpty(), "INCOMPLETE: a scenario was not run.");
            boolean counts = scenario.data().equals(gated);
            if (which.equals("REJECTED") || which.equals("PROVIDER_FAILED")) {
                baseline += counts ? 1 : 0;
                otherBaseline += counts ? 0 : 1;
                continue;
            }
            String label = answers.get(scenario.key());
            refuseUnless(label != null, "INCOMPLETE: a scenario is not labelled.");
            if (!label.equals("TIE")) {
                boolean model = label.equals(which);
                gemini += counts && model ? 1 : 0;
                baseline += counts && !model ? 1 : 0;
                otherGemini += !counts && model ? 1 : 0;
                otherBaseline += !counts && !model ? 1 : 0;
            }
        }
        boolean pass = gemini >= plan.gate("minGeminiPreferred").asInt()
                && baseline <= plan.gate("maxBaselinePreferred").asInt();
        return "real scenarios: gemini preferred " + gemini + ", baseline preferred " + baseline + ": "
                + (pass ? "PASS" : "FAIL") + "\nsynthetic (not gated): gemini " + otherGemini + ", baseline "
                + otherBaseline + "\nThe automatic gates of the run must pass too: this is one gate of several.";
    }

    private static void write(Path file, JsonNode node) throws IOException {
        Files.writeString(file, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(node), StandardCharsets.UTF_8);
    }

    private static void refuseUnless(boolean condition, String message) {
        if (!condition) {
            throw new IllegalArgumentException(message);
        }
    }
}
