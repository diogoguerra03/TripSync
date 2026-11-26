package com.tripsync.trip;

import com.tripsync.common.TextRules;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Normalisation and rules for the text and date fields of a trip. Messages are generic and never
 * contain the value. The character rules of free text are {@link TextRules}; what is decided here is
 * which rule each field follows, its length, and the country and date rules.
 *
 * <p>Name and city are "lines" of 1..{@value #MAX_LINE} characters. The description is optional multiline
 * text of at most {@value #MAX_DESCRIPTION}; a blank one is null.
 *
 * <p>Country: stripped, then exactly two ASCII letters ({@code [A-Za-z]{2}}; no other script, digit,
 * accent or inner space), normalised to upper-case (Locale.ROOT) and a member of
 * {@link Locale#getISOCountries()} (ISO 3166-1 alpha-2) plus the documented exception XK (Kosovo).
 *
 * <p>Dates: year within {@value #MIN_YEAR}..{@value #MAX_YEAR}; see {@link ValidTripDates} for the
 * cross-field rules (the trip length limit is on endDate minus startDate, so up to 366 calendar days
 * counting both ends).
 */
final class TripFields {

    static final int MAX_LINE = 100;
    static final int MAX_DESCRIPTION = 2000;
    static final int MIN_YEAR = 2000;
    static final int MAX_YEAR = 2100;
    static final int MAX_SPAN_DAYS = 365;

    static final String BAD_COUNTRY = "must be a valid ISO 3166-1 alpha-2 country code";
    static final String BAD_YEAR = "year must be between " + MIN_YEAR + " and " + MAX_YEAR;

    /**
     * Codes accepted in addition to the JDK's official ISO 3166-1 alpha-2 list. XK is Kosovo: a
     * user-assigned code widely used (EU, IMF, postal and airline systems) that is not in the official
     * list. UK, EU, AN, UN, ZZ... stay rejected. XK also satisfies the database CHECK (^[A-Z]{2}$).
     */
    private static final Set<String> SUPPLEMENTARY_COUNTRIES = Set.of("XK");

    private static final Set<String> COUNTRIES = Stream.concat(
            Arrays.stream(Locale.getISOCountries()), SUPPLEMENTARY_COUNTRIES.stream())
            .collect(Collectors.toUnmodifiableSet());

    private TripFields() {
    }

    // ---- normalisation (null stays null)

    static String normalizeLine(String raw) {
        return TextRules.normalizeLine(raw);
    }

    /** Blank becomes null: the description is optional, an empty one is "no description". */
    static String normalizeDescription(String raw) {
        return TextRules.normalizeMultiline(raw);
    }

    /**
     * Strips like the other fields, then upper-cases ONLY a value of exactly two ASCII letters. Anything
     * else is returned stripped but untouched, so it is rejected by {@link #countryProblem}: upper-casing
     * first would turn U+0131 (dotless i) into I and U+017F (long s) into S and let them through.
     */
    static String normalizeCountry(String raw) {
        String s = TextRules.normalizeLine(raw);
        return s != null && isTwoAsciiLetters(s) ? s.toUpperCase(Locale.ROOT) : s;
    }

    private static boolean isTwoAsciiLetters(String s) {
        return s.length() == 2 && isAsciiLetter(s.charAt(0)) && isAsciiLetter(s.charAt(1));
    }

    private static boolean isAsciiLetter(char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    }

    // ---- rules: null when valid (or empty/null, which @NotBlank / optionality handle), else a message

    static String lineProblem(String value) {
        return TextRules.lineProblem(value, MAX_LINE);
    }

    static String descriptionProblem(String value) {
        return TextRules.multilineProblem(value, MAX_DESCRIPTION);
    }

    static String countryProblem(String value) {
        if (value == null || value.isEmpty()) {
            return null;
        }
        // Normalised values are exactly two upper-case ASCII letters; anything else was left untouched.
        return COUNTRIES.contains(value) ? null : BAD_COUNTRY;
    }

    /**
     * Cross-field rule shared by POST (via {@link ValidTripDates}) and PATCH: end not before start, and
     * end minus start at most {@value #MAX_SPAN_DAYS} days. Null when valid or when a date is missing.
     */
    static String periodProblem(LocalDate start, LocalDate end) {
        return periodProblem(start, end, false);
    }

    /**
     * Same rule, worded for an error reported on startDate (a PATCH that sent only startDate): the message
     * talks about endDate instead of referring to the field itself.
     */
    static String periodProblemOnStartDate(LocalDate start, LocalDate end) {
        return periodProblem(start, end, true);
    }

    private static String periodProblem(LocalDate start, LocalDate end, boolean onStartDate) {
        if (start == null || end == null) {
            return null;
        }
        if (end.isBefore(start)) {
            return onStartDate ? "must not be after endDate" : "must not be before startDate";
        }
        if (ChronoUnit.DAYS.between(start, end) > MAX_SPAN_DAYS) {
            return onStartDate
                    ? "must be at most " + MAX_SPAN_DAYS + " days before endDate"
                    : "must be at most " + MAX_SPAN_DAYS + " days after startDate";
        }
        return null;
    }

    static String dateProblem(LocalDate value) {
        if (value == null) {
            return null;
        }
        return value.getYear() < MIN_YEAR || value.getYear() > MAX_YEAR ? BAD_YEAR : null;
    }
}
