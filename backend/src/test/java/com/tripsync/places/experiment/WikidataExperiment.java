package com.tripsync.places.experiment;

import com.tripsync.places.experiment.ExperimentPlan.City;
import com.tripsync.places.experiment.ExperimentRunner.Centre;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Phase 12.3C.1F: the bounded Wikidata feasibility experiment (test tree, not part of the application). Free public
 * endpoints, no key, no credits. The queries are GENERIC (a fixed class list, a radius around a saved destination centre,
 * a selection rule): no reference landmark appears anywhere. Everything is frozen in {@link #steps()} and hashed before the
 * first request. Safeguards: dry run by default; at most {@link #MAX_REQUESTS} requests in total; one at a time, at least 5 s
 * apart; no retry; the first anomaly (timeout, HTTP error, 429, malformed or empty answer) writes a terminal STOPPED and
 * nothing more is sent; a ledger is written BEFORE each request; a lock file; a step is never run twice. The contact string of
 * the User-Agent comes from the environment at run time and is written nowhere (not in the ledger, the queries or the answers).
 */
public final class WikidataExperiment {

    public static final int MAX_REQUESTS = 20;
    public static final long MIN_PACING_MILLIS = 5_000;
    public static final String CONTACT_VARIABLE = "TRIPSYNC_WIKIMEDIA_CONTACT";
    public static final String APPROVAL_VARIABLE = "TRIPSYNC_LIVE_VALIDATION_APPROVAL";
    public static final String APPROVAL_VALUE = "wikidata-feasibility-20-requests";
    static final String WDQS = "https://query-next.wikidata.org/sparql";
    static final String WIKIPEDIA = "https://en.wikipedia.org/w/api.php";
    static final double RADIUS_KM = ExperimentPlan.RADIUS_METERS / 1000.0;
    static final int WDQS_LIMIT = 300;
    private static final Pattern CONTACT_FREE = Pattern.compile("[\\w.@+-]+");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** One frozen request. {@code group} is W1 (WDQS) or W2 (Wikipedia geosearch). */
    public record Step(String id, String group, String city, URI uri, String accept) {
    }

    /** What the network gave back; the real client fills it, a test fakes it. */
    public record Reply(int status, String contentType, String retryAfter, byte[] body) {
    }

    public interface Fetch {
        Reply get(URI uri, String accept, String userAgent) throws IOException;
    }

    private WikidataExperiment() {
    }

    // ---- the frozen queries --------------------------------------------------------------------------------------

    /** The class list is generic and fixed: museum, tourist attraction, monument, castle, church building, archaeological site. */
    static final String CLASSES = "wd:Q33506 wd:Q570116 wd:Q4989906 wd:Q23413 wd:Q16970 wd:Q839954";

    /** The language of the local label by city (the user language, Portuguese, is always asked too). */
    static String localLanguage(City city) {
        return switch (city.label()) {
            case "paris" -> "fr";
            case "kyoto" -> "ja";
            default -> "pt";
        };
    }

    /**
     * The SPARQL template for one destination (WDQS v2 / QLever syntax: a 2-argument {@code geof:distance} in km, the
     * documented geospatial rewrite). Items of the generic classes (or World-Heritage designated) within the radius, with the
     * sitelink count, museum/heritage/UNESCO flags and labels in English, the local language and Portuguese, ordered by
     * sitelink count (ties by item) and limited. The selection rule is applied offline to this order.
     */
    static String query(City city, Centre centre) {
        return String.join("\n",
                "PREFIX geo: <http://www.opengis.net/ont/geosparql#>",
                "PREFIX geof: <http://www.opengis.net/def/function/geosparql/>",
                "PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>",
                "SELECT ?item ?loc ?dist ?sitelinks ?museum ?heritage ?unesco ?labelEn ?labelLocal ?labelPt WHERE {",
                "  {",
                "    SELECT DISTINCT ?item ?loc ?dist WHERE {",
                "      { VALUES ?class { " + CLASSES + " } ?item wdt:P31/wdt:P279* ?class . }",
                "      UNION",
                "      { ?item wdt:P1435 wd:Q9259 . }",
                "      ?item wdt:P625 ?loc .",
                "      BIND(\"POINT(" + centre.longitude() + " " + centre.latitude() + ")\"^^geo:wktLiteral AS ?centre)",
                "      BIND(geof:distance(?centre, ?loc) AS ?dist)",
                "      FILTER(?dist <= xsd:decimal(\"" + RADIUS_KM + "\"))",
                "    }",
                "  }",
                "  OPTIONAL { ?item wikibase:sitelinks ?sitelinks . }",
                "  BIND(EXISTS { ?item wdt:P31/wdt:P279* wd:Q33506 } AS ?museum)",
                "  BIND(EXISTS { ?item wdt:P1435 ?designation } AS ?heritage)",
                "  BIND(EXISTS { ?item wdt:P757 ?worldHeritageId } AS ?unesco)",
                "  OPTIONAL { ?item rdfs:label ?labelEn . FILTER(LANG(?labelEn) = \"en\") }",
                "  OPTIONAL { ?item rdfs:label ?labelLocal . FILTER(LANG(?labelLocal) = \"" + localLanguage(city) + "\") }",
                "  OPTIONAL { ?item rdfs:label ?labelPt . FILTER(LANG(?labelPt) = \"pt\") }",
                "}",
                "ORDER BY DESC(?sitelinks) ?item",
                "LIMIT " + WDQS_LIMIT, "");
    }

    static URI wdqsUri(String query) {
        return URI.create(WDQS + "?query=" + URLEncoder.encode(query, StandardCharsets.UTF_8));
    }

    /** Wikipedia GeoData search around the centre: titles, coordinates and distance only (never article text). */
    static URI geosearchUri(Centre centre) {
        return URI.create(WIKIPEDIA + "?action=query&list=geosearch&gscoord=" + centre.latitude() + "%7C" + centre.longitude()
                + "&gsradius=" + ExperimentPlan.RADIUS_METERS + "&gslimit=500&gsprop=type%7Cname&format=json&formatversion=2");
    }

    /** W1 for the four cities, then W2 for the four cities: eight requests, the whole planned experiment. */
    public static List<Step> steps(Map<String, Centre> centres) {
        List<Step> steps = new ArrayList<>();
        for (City city : ExperimentPlan.CITIES) {
            steps.add(new Step("W1-" + city.label(), "W1", city.label(), wdqsUri(query(city, centres.get(city.label()))),
                    "application/sparql-results+json"));
        }
        for (City city : ExperimentPlan.CITIES) {
            steps.add(new Step("W2-" + city.label(), "W2", city.label(), geosearchUri(centres.get(city.label())),
                    "application/json"));
        }
        return steps;
    }

    public static String hash(Map<String, Centre> centres) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (Step step : steps(centres)) {
                digest.update((step.id() + "\n" + step.uri() + "\n" + step.accept() + "\n").getBytes(StandardCharsets.UTF_8));
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // ---- run -----------------------------------------------------------------------------------------------------

    public interface Sleeper {
        void sleep(long millis) throws InterruptedException;
    }

    public record Result(int requests, String stopReason) {
    }

    /** Runs the steps of a group in order, or refuses; never more than {@link #MAX_REQUESTS} in total over the whole ledger. */
    public static Result run(String group, Path out, Path centresDir, String approval, String contact, Fetch fetch,
            Sleeper sleeper, long pacingMillis, java.util.function.LongSupplier nanos) throws IOException, InterruptedException {
        refuse(APPROVAL_VALUE.equals(approval), "Missing approval: set " + APPROVAL_VARIABLE + ".");
        refuse(contact != null && CONTACT_FREE.matcher(contact).matches() && contact.length() <= 120,
                "Set " + CONTACT_VARIABLE + " to the contact for the User-Agent.");
        refuse(pacingMillis >= MIN_PACING_MILLIS, "At least 5 seconds between requests.");
        Map<String, Centre> centres = ExperimentRunner.loadCentres(centresDir);
        List<Step> steps = steps(centres).stream().filter(s -> s.group().equals(group)).toList();
        refuse(!steps.isEmpty(), "Unknown group " + group + " (W1 or W2).");
        Files.createDirectories(out.resolve("raw"));
        Path lock = out.resolve("run.lock");
        try {
            Files.createFile(lock);
        } catch (java.nio.file.FileAlreadyExistsException e) {
            throw new IllegalArgumentException("REFUSED: another run is active, or one crashed: inspect the ledger.");
        }
        try {
            ObjectNode ledger = loadLedger(out, hash(centres));
            refuse(!"STOPPED".equals(ledger.path("status").asString()), "The experiment was stopped ("
                    + ledger.path("stopReason").asString() + "): it is never continued.");
            String userAgent = "TripSyncFeasibility/0.1 (" + contact + ")";
            int sent = 0;
            for (Step step : steps) {
                ArrayNode entries = (ArrayNode) ledger.get("entries");
                refuse(entries.size() < MAX_REQUESTS, "The 20-request ceiling is reached.");
                refuse(inFlight(entries) == null, "A request has no recorded outcome: the experiment was interrupted.");
                if (find(entries, step.id()) != null) {
                    throw new IllegalArgumentException("REFUSED: " + step.id() + " was already attempted.");
                }
                if (sent > 0) {
                    sleeper.sleep(pacingMillis);
                }
                ObjectNode entry = entries.addObject();
                entry.put("id", step.id()).put("state", "SENT").put("http", 0).put("bytes", 0).put("returned", 0)
                        .put("elapsedMs", -1).put("note", "");
                save(out, ledger); // recorded BEFORE the request
                sent++;
                long started = nanos.getAsLong();
                Reply reply;
                String stop = null;
                try {
                    reply = fetch.get(step.uri(), step.accept(), userAgent);
                } catch (IOException e) {
                    reply = null;
                    stop = e.getMessage() != null && e.getMessage().equals("TIMEOUT") ? "TIMEOUT" : "NETWORK";
                }
                long elapsed = (nanos.getAsLong() - started) / 1_000_000;
                int returned = 0;
                if (reply != null) {
                    entry.put("http", reply.status()).put("bytes", reply.body().length);
                    if (reply.retryAfter() != null) {
                        entry.put("retryAfter", reply.retryAfter());
                    }
                    Files.write(out.resolve("raw").resolve(step.id() + ".json"), reply.body());
                    Check check = check(step, reply);
                    stop = check.stop();
                    returned = check.returned();
                }
                entry.put("state", stop == null ? "OK" : "FAILED").put("returned", returned).put("elapsedMs", elapsed)
                        .put("note", stop == null ? "" : stop);
                if (stop != null) {
                    ledger.put("status", "STOPPED").put("stopReason", step.id() + ":" + stop);
                }
                save(out, ledger);
                if (stop != null) {
                    assertNoContact(out, contact);
                    return new Result(sent, stop);
                }
            }
            assertNoContact(out, contact);
            return new Result(sent, null);
        } finally {
            Files.deleteIfExists(lock);
        }
    }

    record Check(int returned, String stop) {
    }

    /** Every stop condition readable from an answer: status, type, shape, QIDs, coordinates, and an empty large-city answer. */
    static Check check(Step step, Reply reply) {
        if (reply.status() != 200) {
            return new Check(0, "HTTP_" + reply.status());
        }
        String type = reply.contentType() == null ? "" : reply.contentType().toLowerCase(Locale.ROOT);
        if (!type.contains("json")) {
            return new Check(0, "NOT_JSON");
        }
        JsonNode root;
        try {
            root = JSON.readTree(reply.body());
        } catch (RuntimeException e) {
            return new Check(0, "MALFORMED_JSON");
        }
        if (root == null || !root.isObject()) {
            return new Check(0, "MALFORMED_SHAPE");
        }
        int returned;
        if (step.group().equals("W1")) {
            JsonNode rows = root.path("results").path("bindings");
            if (!rows.isArray()) {
                return new Check(0, "MALFORMED_SHAPE");
            }
            returned = rows.size();
            Pattern qid = Pattern.compile("^http://www\\.wikidata\\.org/entity/Q[1-9][0-9]*$");
            for (JsonNode row : rows) {
                if (!qid.matcher(row.path("item").path("value").asString("")).matches() || !row.path("loc").has("value")) {
                    return new Check(returned, "MALFORMED_ROW");
                }
            }
            if (returned > WDQS_LIMIT) {
                return new Check(returned, "ANSWER_LARGER_THAN_ASKED");
            }
        } else {
            if (root.has("error") || !root.path("query").path("geosearch").isArray()) {
                return new Check(0, "MALFORMED_SHAPE");
            }
            returned = root.path("query").path("geosearch").size();
            if (returned > 500) {
                return new Check(returned, "ANSWER_LARGER_THAN_ASKED");
            }
        }
        if (returned == 0 && ExperimentPlan.CITIES.stream().anyMatch(c -> step.city().equals(c.label())
                && c.destinationClass() == ExperimentPlan.DestinationClass.LARGE)) {
            return new Check(0, "EMPTY_ANSWER");
        }
        return new Check(returned, null);
    }

    // ---- ledger --------------------------------------------------------------------------------------------------

    private static ObjectNode loadLedger(Path out, String matrixHash) throws IOException {
        Path file = out.resolve("ledger.json");
        if (Files.exists(file)) {
            ObjectNode ledger = (ObjectNode) JSON.readTree(Files.readString(file, StandardCharsets.UTF_8));
            refuse(matrixHash.equals(ledger.path("matrixHash").asString()), "The ledger belongs to a different matrix.");
            return ledger;
        }
        ObjectNode ledger = JSON.createObjectNode();
        ledger.put("matrixHash", matrixHash).put("maxRequests", MAX_REQUESTS).put("status", "ACTIVE").put("stopReason", "");
        ledger.putArray("entries");
        save(out, ledger);
        return ledger;
    }

    private static void save(Path out, ObjectNode ledger) throws IOException {
        Path tmp = out.resolve("ledger.json.tmp");
        Files.writeString(tmp, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(ledger), StandardCharsets.UTF_8);
        Files.move(tmp, out.resolve("ledger.json"), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }

    private static JsonNode find(ArrayNode entries, String id) {
        for (JsonNode e : entries) {
            if (e.path("id").asString().equals(id)) {
                return e;
            }
        }
        return null;
    }

    private static JsonNode inFlight(ArrayNode entries) {
        for (JsonNode e : entries) {
            if ("SENT".equals(e.path("state").asString())) {
                return e;
            }
        }
        return null;
    }

    static void assertNoContact(Path out, String contact) throws IOException {
        try (var files = Files.walk(out)) {
            for (Path file : files.filter(Files::isRegularFile).toList()) {
                if (Files.readString(file, StandardCharsets.ISO_8859_1).contains(contact)) {
                    throw new IllegalStateException("The contact string was found in an output file: delete the folder.");
                }
            }
        }
    }

    private static void refuse(boolean condition, String message) {
        if (!condition) {
            throw new IllegalArgumentException(message.startsWith("REFUSED") ? message : "REFUSED: " + message);
        }
    }

    // ---- real network ---------------------------------------------------------------------------------------------

    /** GET, no redirect, no retry, one overall deadline, size cap enforced while reading. */
    public static Fetch http(Duration timeout) {
        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        return (uri, accept, userAgent) -> {
            if (!uri.getScheme().equals("https") || !(uri.getHost().equals("query-next.wikidata.org")
                    || uri.getHost().equals("en.wikipedia.org") || uri.getHost().equals("www.wikidata.org"))) {
                throw new IOException("HOST_NOT_ALLOWED");
            }
            long deadline = System.nanoTime() + timeout.toNanos();
            try {
                HttpRequest request = HttpRequest.newBuilder(uri).timeout(timeout).header("Accept", accept)
                        .header("User-Agent", userAgent).GET().build();
                HttpResponse<InputStream> response = client.sendAsync(request, HttpResponse.BodyHandlers.ofInputStream())
                        .get(timeout.toNanos(), java.util.concurrent.TimeUnit.NANOSECONDS);
                try (InputStream stream = response.body()) {
                    byte[] body = ExperimentTransport.readWithin(stream, 8 * 1024 * 1024, deadline - System.nanoTime());
                    return new Reply(response.statusCode(), response.headers().firstValue("Content-Type").orElse(""),
                            response.headers().firstValue("Retry-After").orElse(null), body);
                }
            } catch (java.util.concurrent.TimeoutException e) {
                throw new IOException("TIMEOUT");
            } catch (java.util.concurrent.ExecutionException e) {
                boolean timedOut = false;
                for (Throwable c = e.getCause(); c != null && !timedOut; c = c.getCause()) {
                    timedOut = c instanceof java.net.http.HttpTimeoutException;
                }
                throw new IOException(timedOut ? "TIMEOUT" : "NETWORK");
            } catch (ExperimentTransport.TransportException e) {
                throw new IOException(e.category());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("INTERRUPTED");
            }
        };
    }

    // ---- command line --------------------------------------------------------------------------------------------

    public static void main(String[] args) throws Exception {
        boolean live = false;
        String group = null;
        Path out = null;
        Path centres = null;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--live" -> live = true;
                case "--group" -> group = args[++i];
                case "--out" -> out = Path.of(args[++i]);
                case "--centres" -> centres = Path.of(args[++i]);
                default -> throw new IllegalArgumentException("Unknown argument: " + args[i]);
            }
        }
        if (centres == null || out == null) {
            throw new IllegalArgumentException("--out and --centres are required");
        }
        try {
            Map<String, Centre> loaded = ExperimentRunner.loadCentres(centres);
            if (!live) {
                System.out.println("DRY RUN (nothing is sent). matrix hash " + hash(loaded) + ", ceiling " + MAX_REQUESTS
                        + " requests, at least 5 s apart.");
                for (Step step : steps(loaded)) {
                    System.out.println(step.id() + "  " + step.uri().getHost());
                }
                System.out.println(query(ExperimentPlan.PARIS, loaded.get("paris")));
                return;
            }
            Result result = run(group, out, centres, System.getenv(APPROVAL_VARIABLE), System.getenv(CONTACT_VARIABLE),
                    http(Duration.ofSeconds(75)), Thread::sleep, 5_500, System::nanoTime);
            System.out.println("requests=" + result.requests() + " stop=" + result.stopReason());
        } catch (IllegalArgumentException | IllegalStateException e) {
            System.err.println(e.getMessage());
            System.exit(3);
        }
    }
}
