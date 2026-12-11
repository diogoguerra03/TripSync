package com.tripsync.planning;

import com.tripsync.places.CandidateProvider.DestinationMatch;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

/**
 * Which place a trip's destination is, from what a geocoding search returned. Pure.
 *
 * <p>A match counts only if it is in the TRIP'S country, is a city (the provider's {@code result_type}) and has a name
 * that equals the trip's city once case, accents and punctuation are folded away. Nothing is guessed: a destination
 * with no such match is not found, and one with two such matches in different places that the provider ranks about
 * equally is ambiguous (Springfield). One place the provider lists twice (a few hundred metres apart) is not.
 *
 * <p>Public for the live validation and the offline replay, which apply it to what the provider answered.
 */
public final class DestinationRules {

    /** Matches closer than this are the same place. */
    static final double SAME_PLACE_METERS = 15_000;
    /** A second place is comparable to the first when its confidence is at least this share of the first's. */
    static final double COMPARABLE_CONFIDENCE = 0.8;

    private DestinationRules() {
    }

    /** Where the destination is. */
    public record Centre(double latitude, double longitude) {

        @Override
        public String toString() {
            return "Centre[redacted]";
        }
    }

    public sealed interface Resolution {
        record Found(Centre centre) implements Resolution {
        }

        record NotFound() implements Resolution {
        }

        record Ambiguous() implements Resolution {
        }
    }

    public static Resolution resolve(String city, String country, List<DestinationMatch> matches) {
        String wanted = fold(city);
        String code = country.toLowerCase(Locale.ROOT);
        List<DestinationMatch> accepted = new ArrayList<>();
        for (DestinationMatch match : matches) {
            if (code.equals(match.countryCode()) && "city".equals(match.resultType())
                    && match.names().stream().anyMatch(name -> fold(name).equals(wanted))) {
                accepted.add(match);
            }
        }
        if (wanted.isEmpty() || accepted.isEmpty()) {
            return new Resolution.NotFound();
        }
        DestinationMatch first = accepted.get(0);
        for (DestinationMatch other : accepted.subList(1, accepted.size())) {
            boolean elsewhere = CandidateRules.distance(first.latitude(), first.longitude(), other.latitude(),
                    other.longitude()) > SAME_PLACE_METERS;
            if (elsewhere && comparable(first, other)) {
                return new Resolution.Ambiguous();
            }
        }
        return new Resolution.Found(new Centre(first.latitude(), first.longitude()));
    }

    /** Without both confidences nothing says the first is the better, so they are comparable. */
    private static boolean comparable(DestinationMatch first, DestinationMatch other) {
        return first.confidence() == null || other.confidence() == null
                || other.confidence() >= first.confidence() * COMPARABLE_CONFIDENCE;
    }

    /** Case, accents and punctuation folded away, spaces collapsed: "São  Paulo" and "sao-paulo" are alike. */
    public static String fold(String text) {
        if (text == null) {
            return "";
        }
        String decomposed = Normalizer.normalize(text, Normalizer.Form.NFKD);
        StringBuilder folded = new StringBuilder(decomposed.length());
        decomposed.codePoints().forEach(cp -> {
            if (Character.getType(cp) == Character.NON_SPACING_MARK) {
                return;
            }
            if (Character.isLetterOrDigit(cp)) {
                folded.appendCodePoint(Character.toLowerCase(cp));
            } else if (folded.length() > 0 && folded.charAt(folded.length() - 1) != ' ') {
                folded.append(' ');
            }
        });
        return folded.toString().strip();
    }

    /** For the cache: whether a result can be reused for this city at all. */
    public static Optional<String> key(String city, String country) {
        String folded = fold(city);
        return folded.isEmpty() ? Optional.empty() : Optional.of(folded + "|" + country.toLowerCase(Locale.ROOT));
    }
}
