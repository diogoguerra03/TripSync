package com.tripsync.places;

import java.time.Duration;
import java.util.List;

/**
 * Synthetic fixtures of the candidate tests, in the documented shape of the provider's answers (GeoJSON features of
 * the Places API, {@code results} of the geocoding search). Every name, coordinate, id and credit is made up for the
 * tests; none is real provider data, and nothing here holds a real key.
 */
final class CandidateTestSupport {

    static final String FAKE_KEY = "fake-candidate-key-0123456789";
    static final String CREDIT = "© OpenStreetMap contributors";

    private CandidateTestSupport() {
    }

    static CandidateProperties properties() {
        return properties(Duration.ofSeconds(5), 256 * 1024);
    }

    static CandidateProperties properties(Duration requestTimeout, int maxBytes) {
        return new CandidateProperties(true, FAKE_KEY, null, requestTimeout, Duration.ofSeconds(20), maxBytes, null,
                null, null, null, null, null, null, null, null);
    }

    /** A Places feature with every field the parser reads. */
    static String feature(String name, double lat, double lon, String placeId, String credit, String... categories) {
        StringBuilder json = new StringBuilder("{\"type\":\"Feature\",\"properties\":{");
        json.append("\"name\":").append(quote(name)).append(",\"lat\":").append(lat).append(",\"lon\":").append(lon);
        if (placeId != null) {
            json.append(",\"place_id\":").append(quote(placeId));
        }
        if (credit != null) {
            json.append(",\"datasource\":{\"sourcename\":\"openstreetmap\",\"attribution\":").append(quote(credit))
                    .append(",\"license\":\"Open Database License\"}");
        }
        json.append(",\"categories\":[");
        for (int i = 0; i < categories.length; i++) {
            json.append(i == 0 ? "" : ",").append(quote(categories[i]));
        }
        return json.append("]},\"geometry\":{\"type\":\"Point\",\"coordinates\":[").append(lon).append(',')
                .append(lat).append("]}}").toString();
    }

    static String collection(String... features) {
        return "{\"type\":\"FeatureCollection\",\"features\":[" + String.join(",", features) + "]}";
    }

    /** A geocoding result of the destination search. */
    static String city(String name, String countryCode, String resultType, double lat, double lon,
            Double confidence) {
        return "{\"name\":" + quote(name) + ",\"country_code\":" + quote(countryCode) + ",\"result_type\":"
                + quote(resultType) + ",\"lat\":" + lat + ",\"lon\":" + lon
                + (confidence == null ? "" : ",\"rank\":{\"confidence\":" + confidence + "}") + "}";
    }

    static String results(String... results) {
        return "{\"results\":[" + String.join(",", results) + "]}";
    }

    static String quote(String text) {
        StringBuilder out = new StringBuilder("\"");
        text.codePoints().forEach(cp -> {
            switch (cp) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\n' -> out.append("\\n");
                case '\t' -> out.append("\\t");
                default -> {
                    if (cp < 0x20 || cp == 0x2028 || cp == 0x2029 || (cp >= 0x202A && cp <= 0x202E)) {
                        out.append(String.format("\\u%04x", cp));
                    } else {
                        out.appendCodePoint(cp);
                    }
                }
            }
        });
        return out.append('"').toString();
    }

    static List<String> list(String... values) {
        return List.of(values);
    }
}
