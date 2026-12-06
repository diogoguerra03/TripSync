package com.tripsync.places;

import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.planning.DestinationRules;
import com.tripsync.planning.DestinationRules.Resolution;
import com.tripsync.planning.Interest;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * THE BOUNDED LIVE VALIDATION OF CANDIDATE RETRIEVAL AGAINST GEOAPIFY. Prepared, not run. It is a command-line program
 * (not a test, not an endpoint, not part of the application) and it spends the real provider's credits, so it needs
 * the user's separate approval; see tools/live-validation/README.md for the exact instructions.
 *
 * <p>What it does: public destinations only (eight cities), for each one geocoding request (1 credit) and, if the
 * destination resolves, one Places request of 20 places (1 credit) for each of four interests: at most
 * {@value #MAX_CREDITS} credits in all, counted BEFORE each request from its worst case, so the cap cannot be passed.
 * Sequential, at least one second between two requests, no retry. It stops at the first request that fails, at
 * any answer that is not the documented shape, and at any answer that charges more than was counted.
 *
 * <p>It uses the production provider ({@link GeoapifyCandidateProvider}) and the production destination rules, so what
 * it validates is what the application would do. The key is read from the environment, sent in a header or the query as
 * the provider does, and never printed or saved: everything written is scanned for it before the program ends. What
 * is recorded: the raw answers (outside the repository), a report of which fields were present (the open points of the
 * report of Phase 12.3B) and the exact list of requests, so that the run can be repeated and compared. Private
 * data cannot enter: there is none (no user, no trip, no database).
 */
public final class GeoapifyLiveValidation {

    static final int MAX_CREDITS = 40;
    /** What the account must still have, beyond the cap, so that the run never eats into the reserve. */
    static final int RESERVE_CREDITS = 300;
    static final String APPROVAL_VARIABLE = "TRIPSYNC_LIVE_VALIDATION_APPROVAL";
    static final String APPROVAL_VALUE = "geoapify-40-credits";
    static final String KEY_VARIABLE = "GEOAPIFY_API_KEY";
    static final int PLACES_PER_REQUEST = 20;
    static final int RADIUS_METERS = 8_000;

    record Destination(String label, String city, String country) {
    }

    /** Public places only. The last one is a small town, to see what a sparse destination returns. */
    static final List<Destination> DESTINATIONS = List.of(
            new Destination("lisbon", "Lisbon", "PT"), new Destination("porto", "Porto", "PT"),
            new Destination("madrid", "Madrid", "ES"), new Destination("paris", "Paris", "FR"),
            new Destination("rome", "Rome", "IT"), new Destination("kyoto", "Kyoto", "JP"),
            new Destination("reykjavik", "Reykjavik", "IS"), new Destination("obidos", "Obidos", "PT"));

    static final List<Interest> INTERESTS = List.of(Interest.LANDMARKS, Interest.MUSEUMS, Interest.FOOD, Interest.NATURE);

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** Everything a run needs; the program builds it from the environment and the arguments. */
    record Config(boolean live, String apiKey, String approval, int remainingCredits, Path out, Path repositoryRoot,
            Duration pacing, java.net.URI geocoding, java.net.URI places) {
    }

    /** The outcome, also written as report.json. */
    record Outcome(int requests, int credits, String stopReason, Path report) {
    }

    private GeoapifyLiveValidation() {
    }

    public static void main(String[] args) throws Exception {
        boolean live = false;
        int remaining = -1;
        Path out = null;
        for (int i = 0; i < args.length; i++) {
            switch (args[i]) {
                case "--live" -> live = true;
                case "--remaining-credits" -> remaining = Integer.parseInt(args[++i]);
                case "--out" -> out = Path.of(args[++i]);
                default -> throw new IllegalArgumentException("Unknown argument: " + args[i]);
            }
        }
        Path root = Path.of("").toAbsolutePath().normalize();
        while (root.getParent() != null && !Files.exists(root.resolve(".git"))) {
            root = root.getParent();
        }
        Path target = out != null ? out : Path.of("D:/tmp/tripsync-live-validation",
                "geoapify-" + Instant.now().toString().replace(':', '-'));
        Config config = new Config(live, System.getenv(KEY_VARIABLE), System.getenv(APPROVAL_VARIABLE), remaining,
                target, root, Duration.ofMillis(1_100), GeoapifyCandidateProvider.GEOCODING,
                GeoapifyCandidateProvider.PLACES);
        Outcome outcome = execute(config);
        System.out.println("requests=" + outcome.requests() + " credits=" + outcome.credits() + " stop="
                + outcome.stopReason() + (outcome.report() == null ? "" : " report=" + outcome.report()));
    }

    /** The request plan, as text: what a run would do, spending nothing. */
    static String plan() {
        StringBuilder text = new StringBuilder("Geoapify live validation plan (nothing is sent in a dry run)\n");
        int credits = 0;
        for (Destination destination : DESTINATIONS) {
            text.append("- ").append(destination.label()).append(": geocoding 1 credit");
            credits++;
            for (Interest interest : INTERESTS) {
                text.append("; places ").append(interest.wireName()).append(" (20 places) 1 credit");
                credits++;
            }
            text.append('\n');
        }
        return text.append("Worst case: ").append(credits).append(" credits, at most ").append(MAX_CREDITS)
                .append(" allowed; sequential, one request a second at most, no retry.\n").toString();
    }

    /** Validates, then (only with {@code live}) runs. Never sends anything for a dry run or a refused one. */
    static Outcome execute(Config config) throws IOException, InterruptedException {
        if (worstCase() > MAX_CREDITS) {
            throw new IllegalStateException("The plan costs more than the cap");
        }
        if (!config.live()) {
            System.out.print(plan());
            return new Outcome(0, 0, "DRY_RUN", null);
        }
        refuseUnless(APPROVAL_VALUE.equals(config.approval()), "Missing approval: set " + APPROVAL_VARIABLE
                + " to the exact value given in tools/live-validation/README.md, after the user approved the run.");
        refuseUnless(config.apiKey() != null && !config.apiKey().isBlank() && !config.apiKey().contains("replace_me"),
                KEY_VARIABLE + " is not set in the environment.");
        refuseUnless(config.remainingCredits() >= MAX_CREDITS + RESERVE_CREDITS, "Check the credits remaining on the "
                + "Geoapify dashboard and pass --remaining-credits N with N at least " + (MAX_CREDITS + RESERVE_CREDITS)
                + ": the run must not eat into the reserve.");
        Path out = config.out().toAbsolutePath().normalize();
        refuseUnless(!out.startsWith(config.repositoryRoot().toAbsolutePath().normalize()),
                "The output directory must be outside the repository.");
        refuseUnless(!Files.exists(out) || isEmpty(out), "The output directory must be new or empty.");
        Files.createDirectories(out.resolve("raw"));
        return run(config, out);
    }

    static int worstCase() {
        return DESTINATIONS.size() * (1 + INTERESTS.size() * (PLACES_PER_REQUEST / 20));
    }

    private static void refuseUnless(boolean condition, String message) {
        if (!condition) {
            throw new IllegalArgumentException(message);
        }
    }

    private static boolean isEmpty(Path directory) throws IOException {
        try (Stream<Path> files = Files.list(directory)) {
            return files.findAny().isEmpty();
        }
    }

    private static Outcome run(Config config, Path out) throws IOException, InterruptedException {
        AtomicReference<byte[]> last = new AtomicReference<>();
        CandidateProperties properties = new CandidateProperties(true, config.apiKey(), null, Duration.ofSeconds(8), null,
                null, RADIUS_METERS, null, null, null, null, null, null, null, null);
        GeoapifyCandidateProvider provider = new GeoapifyCandidateProvider(properties, config.geocoding(),
                config.places(), last::set);
        ObjectNode report = JSON.createObjectNode();
        report.put("startedAt", Instant.now().toString());
        report.put("maxCredits", MAX_CREDITS).put("radiusMeters", RADIUS_METERS);
        List<String> requestLog = new ArrayList<>();
        ObjectNode destinations = report.putObject("destinations");
        TreeSet<String> propertyKeys = new TreeSet<>();
        TreeSet<String> datasourceKeys = new TreeSet<>();
        int[] counts = new int[7]; // features, name, place_id, datasource.attribution, categories, distance, usable
        int requests = 0;
        int credits = 0;
        String stop = "COMPLETED";
        Instant lastRequest = Instant.EPOCH;

        outer:
        for (Destination destination : DESTINATIONS) {
            ObjectNode entry = destinations.putObject(destination.label());
            // Counted before the request, from its worst case.
            if (credits + 1 > MAX_CREDITS) {
                stop = "CREDIT_CAP";
                break;
            }
            credits++;
            requests++;
            pause(config.pacing(), lastRequest);
            lastRequest = Instant.now();
            requestLog.add("GET geocode/search text=" + destination.city() + " type=city filter=countrycode:"
                    + destination.country().toLowerCase());
            List<DestinationMatch> matches;
            try {
                matches = provider.findDestination(destination.city(), destination.country(), Duration.ofSeconds(8));
            } catch (CandidateProviderException e) {
                stop = "GEOCODING_FAILED:" + e.category();
                entry.put("error", e.category().name());
                break;
            }
            save(out, "raw/" + destination.label() + "-geocoding.json", last.getAndSet(null), config.apiKey());
            Resolution resolution = DestinationRules.resolve(destination.city(), destination.country(), matches);
            entry.put("resolution", resolution.getClass().getSimpleName());
            entry.put("matches", matches.size());
            if (!(resolution instanceof Resolution.Found found)) {
                continue;
            }
            for (Interest interest : INTERESTS) {
                if (credits + 1 > MAX_CREDITS) {
                    stop = "CREDIT_CAP";
                    break outer;
                }
                credits++;
                requests++;
                pause(config.pacing(), lastRequest);
                lastRequest = Instant.now();
                requestLog.add("POST v2/places categories=" + interest.categories() + " circle " + RADIUS_METERS
                        + " m around the resolved centre, limit " + PLACES_PER_REQUEST);
                PlacesAnswer answer;
                try {
                    answer = provider.findPlaces(interest.categories(), found.centre().latitude(),
                            found.centre().longitude(), RADIUS_METERS, PLACES_PER_REQUEST, Duration.ofSeconds(8));
                } catch (CandidateProviderException e) {
                    stop = "PLACES_FAILED:" + e.category();
                    entry.putObject(interest.wireName()).put("error", e.category().name());
                    break outer;
                }
                byte[] raw = last.getAndSet(null);
                save(out, "raw/" + destination.label() + "-" + interest.wireName() + ".json", raw, config.apiKey());
                ObjectNode result = entry.putObject(interest.wireName());
                result.put("returned", answer.returned()).put("usable", answer.places().size());
                inspect(raw, result, propertyKeys, datasourceKeys, counts);
                if (answer.returned() > PLACES_PER_REQUEST) {
                    // The provider charges for what it returns: more than was counted. Stop; do not spend more.
                    credits += (answer.returned() - 1) / 20; // what the extra places cost
                    stop = "ANSWER_LARGER_THAN_ASKED";
                    break outer;
                }
            }
        }
        report.put("finishedAt", Instant.now().toString());
        report.put("requests", requests).put("creditsCounted", credits).put("stopReason", stop);
        ObjectNode fields = report.putObject("fieldsOfPlacesAnswers");
        fields.put("features", counts[0]).put("withName", counts[1]).put("withPlaceId", counts[2])
                .put("withDatasourceAttribution", counts[3]).put("withCategories", counts[4])
                .put("withDistance", counts[5]).put("usableAfterParsing", counts[6]);
        propertyKeys.forEach(report.putArray("propertyKeysSeen")::add);
        datasourceKeys.forEach(report.putArray("datasourceKeysSeen")::add);
        requestLog.forEach(report.putArray("requests")::add);
        report.put("openPoint1_attribution", counts[0] == 0 ? "no features returned"
                : counts[3] == counts[0] ? "every feature carries datasource.attribution"
                : counts[3] == 0 ? "NO feature carries datasource.attribution: every result would be rejected; "
                        + "the fallback needs the user's decision" : "some features lack datasource.attribution");
        report.put("openPoint4_placeIdShapes", "see raw answers; compare with the autocomplete place ids by hand");
        report.put("nextStep", "Run the offline replay (tools/live-validation/README.md) for the quality table.");
        Path file = out.resolve("report.json");
        Files.writeString(file, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(report),
                StandardCharsets.UTF_8);
        Files.writeString(out.resolve("report.md"), markdown(report), StandardCharsets.UTF_8);
        assertNoKeyAnywhere(out, config.apiKey());
        return new Outcome(requests, credits, stop, file);
    }

    private static void pause(Duration pacing, Instant since) throws InterruptedException {
        long wait = pacing.toMillis() - Duration.between(since, Instant.now()).toMillis();
        if (wait > 0) {
            Thread.sleep(wait);
        }
    }

    /** Which fields the features of one answer carry. Counts only: nothing of a place is copied into the report. */
    private static void inspect(byte[] raw, ObjectNode into, TreeSet<String> propertyKeys,
            TreeSet<String> datasourceKeys, int[] counts) {
        JsonNode features = raw == null ? null : JSON.readTree(raw).get("features");
        if (features == null || !features.isArray()) {
            return;
        }
        int withAttribution = 0;
        for (JsonNode feature : features) {
            JsonNode properties = feature.get("properties");
            counts[0]++;
            if (properties == null || !properties.isObject()) {
                continue;
            }
            properties.propertyNames().forEach(propertyKeys::add);
            counts[1] += properties.hasNonNull("name") ? 1 : 0;
            counts[2] += properties.hasNonNull("place_id") ? 1 : 0;
            counts[4] += properties.hasNonNull("categories") ? 1 : 0;
            counts[5] += properties.hasNonNull("distance") ? 1 : 0;
            JsonNode datasource = properties.get("datasource");
            if (datasource != null && datasource.isObject()) {
                datasource.propertyNames().forEach(datasourceKeys::add);
                if (datasource.hasNonNull("attribution")) {
                    counts[3]++;
                    withAttribution++;
                }
            }
        }
        counts[6] += into.get("usable").asInt();
        into.put("withAttribution", withAttribution);
    }

    /** Writes an answer as received, after making sure it does not contain the key. */
    private static void save(Path out, String name, byte[] raw, String key) throws IOException {
        if (raw == null) {
            return;
        }
        String text = new String(raw, StandardCharsets.UTF_8);
        if (text.contains(key)) {
            text = text.replace(key, "[REDACTED]");
        }
        Files.writeString(out.resolve(name), text, StandardCharsets.UTF_8);
    }

    /** The last check: not one byte written contains the key. A failure deletes the output and names no file text. */
    static void assertNoKeyAnywhere(Path out, String key) throws IOException {
        try (Stream<Path> files = Files.walk(out)) {
            for (Path file : files.filter(Files::isRegularFile).sorted(Comparator.naturalOrder()).toList()) {
                if (Files.readString(file, StandardCharsets.UTF_8).contains(key)) {
                    try (Stream<Path> all = Files.walk(out)) {
                        all.sorted(Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
                    }
                    throw new IllegalStateException("The key was found in an output file; everything was deleted.");
                }
            }
        }
    }

    private static String markdown(ObjectNode report) {
        StringBuilder md = new StringBuilder("# Geoapify live validation report\n\n");
        md.append("- requests: ").append(report.get("requests")).append(", credits counted: ")
                .append(report.get("creditsCounted")).append(" (cap ").append(MAX_CREDITS).append(")\n");
        md.append("- stop reason: ").append(report.get("stopReason")).append("\n");
        md.append("- attribution (open point 1): ").append(report.get("openPoint1_attribution").asString()).append("\n\n");
        md.append("| destination | resolution | interest | returned | usable | with attribution |\n|---|---|---|---|---|---|\n");
        Map<String, JsonNode> entries = new LinkedHashMap<>();
        report.get("destinations").propertyNames().forEach(n -> entries.put(n, report.get("destinations").get(n)));
        entries.forEach((label, entry) -> {
            String resolution = entry.has("resolution") ? entry.get("resolution").asString() : "-";
            boolean any = false;
            for (Interest interest : INTERESTS) {
                JsonNode r = entry.get(interest.wireName());
                if (r != null) {
                    any = true;
                    md.append("| ").append(label).append(" | ").append(resolution).append(" | ")
                            .append(interest.wireName()).append(" | ").append(r.has("returned") ? r.get("returned") : "error")
                            .append(" | ").append(r.has("usable") ? r.get("usable") : "-").append(" | ")
                            .append(r.has("withAttribution") ? r.get("withAttribution") : "-").append(" |\n");
                }
            }
            if (!any) {
                md.append("| ").append(label).append(" | ").append(resolution).append(" | - | - | - | - |\n");
            }
        });
        return md.append("\nProperty keys seen: ").append(report.get("propertyKeysSeen")).append("\n").toString();
    }
}
