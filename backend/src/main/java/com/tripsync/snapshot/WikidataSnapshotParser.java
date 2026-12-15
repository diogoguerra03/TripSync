package com.tripsync.snapshot;

import com.tripsync.common.TextRules;
import com.tripsync.itinerary.Place;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Turns the answer of the Wikidata Query Service (SPARQL JSON results of {@link WikidataClassPolicy#query}) into snapshot
 * places: strict about the shape of the whole answer, tolerant per row. A row that cannot be used (a QID or a coordinate
 * that is not what it must be, no usable label) is counted and dropped; the others are kept. Nothing here invents data
 * and everything read is untrusted text of an outside source.
 */
public final class WikidataSnapshotParser {

    private static final Pattern ITEM = Pattern.compile("^http://www\\.wikidata\\.org/entity/(Q[1-9][0-9]{0,15})$");
    private static final Pattern POINT = Pattern.compile(
            "^Point\\((-?[0-9]{1,3}(?:\\.[0-9]{1,20})?(?:[eE][-+]?[0-9]{1,3})?) (-?[0-9]{1,3}(?:\\.[0-9]{1,20})?(?:[eE][-+]?[0-9]{1,3})?)\\)$",
            Pattern.CASE_INSENSITIVE);
    private static final JsonMapper JSON = JsonMapper.builder().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    private static final Comparator<SnapshotPlace> POSITION = Comparator.comparingDouble(SnapshotPlace::latitude)
            .thenComparingDouble(SnapshotPlace::longitude);

    /** The most rows an answer may have: a bigger one is not what the query asked for. */
    public static final int MAX_ROWS = 5000;

    /** {@code rows}: what the answer had; {@code rejected}: by reason, for the rows dropped; places: sorted by QID number. */
    public record Parsed(List<SnapshotPlace> places, int rows, Map<String, Integer> rejected) {

        public int rejectedTotal() {
            return rejected.values().stream().mapToInt(Integer::intValue).sum();
        }
    }

    private WikidataSnapshotParser() {
    }

    /**
     * @param languages the language tags the query asked labels for, in the order of its {@code ?l0, ?l1...} variables
     * @throws SnapshotException {@code MALFORMED} when the answer is not the documented shape
     */
    public static Parsed parse(byte[] body, List<String> languages) {
        JsonNode bindings;
        try {
            JsonNode root = JSON.readTree(body);
            bindings = root == null || !root.isObject() ? null : root.path("results").path("bindings");
        } catch (JacksonException e) {
            throw new SnapshotException("MALFORMED");
        }
        if (bindings == null || !bindings.isArray() || bindings.size() > MAX_ROWS) {
            throw new SnapshotException("MALFORMED");
        }
        Map<String, SnapshotPlace> byQid = new LinkedHashMap<>();
        Map<String, Integer> rejected = new TreeMap<>();
        int rows = 0;
        for (JsonNode binding : bindings) {
            rows++;
            String reason = null;
            SnapshotPlace place = null;
            if (!binding.isObject()) {
                reason = "NOT_AN_OBJECT";
            } else {
                Matcher item = ITEM.matcher(text(binding, "item"));
                Matcher point = POINT.matcher(text(binding, "loc"));
                if (!item.matches()) {
                    reason = "INVALID_QID";
                } else if (!point.matches()) {
                    reason = "INVALID_COORDINATES";
                } else {
                    double longitude = Double.parseDouble(point.group(1));
                    double latitude = Double.parseDouble(point.group(2));
                    if (!Place.isWithin(latitude, Place.MAX_LATITUDE) || !Place.isWithin(longitude, Place.MAX_LONGITUDE)) {
                        reason = "INVALID_COORDINATES";
                    } else {
                        Map<String, String> labels = labels(binding, languages, item.group(1));
                        if (labels.isEmpty()) {
                            reason = "NO_LABEL";
                        } else {
                            boolean museum = flag(binding, "museum");
                            place = new SnapshotPlace(item.group(1), latitude, longitude,
                                    museum ? SnapshotPlace.Kind.MUSEUM : SnapshotPlace.Kind.LANDMARK, sitelinks(binding),
                                    flag(binding, "heritage"), flag(binding, "unesco"), labels,
                                    museum && flag(binding, "landmarkClass"));
                        }
                    }
                }
            }
            if (place == null) {
                rejected.merge(reason, 1, Integer::sum);
            } else {
                // An item with several coordinates arrives as several rows: the smallest position is kept, always.
                SnapshotPlace seen = byQid.get(place.qid());
                if (seen == null || POSITION.compare(place, seen) < 0) {
                    byQid.put(place.qid(), place);
                }
                if (seen != null) {
                    rejected.merge("DUPLICATE_QID", 1, Integer::sum);
                }
            }
        }
        List<SnapshotPlace> places = new ArrayList<>(byQid.values());
        places.sort(Comparator.comparingLong((SnapshotPlace p) -> Long.parseLong(p.qid().substring(1))));
        return new Parsed(List.copyOf(places), rows, Map.copyOf(rejected));
    }

    private static Map<String, String> labels(JsonNode binding, List<String> languages, String qid) {
        Map<String, String> labels = new TreeMap<>();
        for (int i = 0; i < languages.size(); i++) {
            label(labels, languages.get(i), text(binding, "l" + i), qid);
        }
        label(labels, "mul", text(binding, "lmul"), qid);
        return labels;
    }

    private static void label(Map<String, String> labels, String language, String raw, String qid) {
        String label = TextRules.sanitizeLine(raw, SnapshotPlace.MAX_LABEL);
        // A label that is the identifier itself, or a link, is no name.
        if (label != null && !label.equals(qid) && !SnapshotPlace.QID.matcher(label).matches()
                && !label.toLowerCase(java.util.Locale.ROOT).contains("://")) {
            labels.putIfAbsent(language, label);
        }
    }

    private static String text(JsonNode binding, String name) {
        JsonNode value = binding.path(name).path("value");
        return value.isString() ? value.asString() : "";
    }

    private static boolean flag(JsonNode binding, String name) {
        String value = text(binding, name);
        return value.equals("true") || value.equals("1");
    }

    private static int sitelinks(JsonNode binding) {
        String value = text(binding, "sitelinks");
        if (!value.matches("[0-9]{1,7}")) {
            return 0;
        }
        return Math.min(SnapshotPlace.MAX_SITELINKS, Integer.parseInt(value));
    }

    /** The SHA-256 of the canonical text of the places (they are sorted by QID number). */
    public static String checksum(List<SnapshotPlace> places) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            for (SnapshotPlace p : places.stream().sorted(Comparator.comparingLong(
                    (SnapshotPlace s) -> Long.parseLong(s.qid().substring(1)))).toList()) {
                StringBuilder line = new StringBuilder().append(p.qid()).append('|').append(Double.toString(p.latitude()))
                        .append('|').append(Double.toString(p.longitude())).append('|').append(p.kind()).append('|')
                        .append(p.sitelinks()).append('|').append(p.heritage()).append('|').append(p.unesco());
                if (p.alsoLandmark()) {
                    line.append("|+landmark");
                }
                p.labels().forEach((lang, label) -> line.append('|').append(lang).append('=').append(label));
                digest.update(line.append('\n').toString().getBytes(StandardCharsets.UTF_8));
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
