package com.tripsync.trip;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Normalisation and rules for the text and date fields of a trip. Messages are generic and never
 * contain the value. Deliberately independent of the user package's display-name rules.
 *
 * <p>Name and city (a "line"): every Unicode space separator (NBSP, U+202F, U+3000...) becomes U+0020,
 * then the ends are stripped. Valid: 1..{@value #MAX_LINE} code points (the database counts characters, so
 * this always fits varchar(100)), at least one letter, digit, symbol or punctuation code point, and no
 * control (so no tab/newline), format (zero-width, bidi, BOM, soft hyphen, tags...), unassigned
 * (as known by the running JDK), private-use, line/paragraph separator or unpaired surrogate code
 * point, and none of a few invisible filler letters. Format characters include ZWJ/ZWNJ, so ZWJ emoji
 * sequences and Persian ZWNJ spellings are not accepted in these two fields.
 *
 * <p>Description (optional): CRLF and CR become LF, space separators become U+0020, the ends are stripped
 * and a blank value becomes null. Valid: at most {@value #MAX_DESCRIPTION} code points; newline and tab are
 * the only control characters allowed; the other rejections are as above.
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

    static final String LINE_TOO_LONG = "must be at most " + MAX_LINE + " characters";
    static final String DESCRIPTION_TOO_LONG = "must be at most " + MAX_DESCRIPTION + " characters";
    static final String NOT_ALLOWED = "contains characters that are not allowed or has no visible character";
    static final String DESCRIPTION_NOT_ALLOWED = "contains characters that are not allowed";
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
        return raw == null ? null : spaces(raw).strip();
    }

    /** Blank becomes null: the description is optional, an empty one is "no description". */
    static String normalizeDescription(String raw) {
        if (raw == null) {
            return null;
        }
        String s = spaces(raw.replace("\r\n", "\n").replace('\r', '\n')).strip();
        return s.isEmpty() ? null : s;
    }

    /**
     * Strips like the other fields, then upper-cases ONLY a value of exactly two ASCII letters. Anything
     * else is returned stripped but untouched, so it is rejected by {@link #countryProblem}: upper-casing
     * first would turn U+0131 (dotless i) into I and U+017F (long s) into S and let them through.
     */
    static String normalizeCountry(String raw) {
        if (raw == null) {
            return null;
        }
        String s = spaces(raw).strip();
        return isTwoAsciiLetters(s) ? s.toUpperCase(Locale.ROOT) : s;
    }

    private static boolean isTwoAsciiLetters(String s) {
        return s.length() == 2 && isAsciiLetter(s.charAt(0)) && isAsciiLetter(s.charAt(1));
    }

    private static boolean isAsciiLetter(char c) {
        return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    }

    private static String spaces(String raw) {
        StringBuilder sb = new StringBuilder(raw.length());
        raw.codePoints().forEach(cp ->
                sb.appendCodePoint(Character.getType(cp) == Character.SPACE_SEPARATOR ? ' ' : cp));
        return sb.toString();
    }

    // ---- rules: null when valid (or empty/null, which @NotBlank / optionality handle), else a message

    static String lineProblem(String value) {
        if (value == null || value.isEmpty()) {
            return null;
        }
        if (value.codePointCount(0, value.length()) > MAX_LINE) {
            return LINE_TOO_LONG;
        }
        boolean visible = false;
        int[] cps = value.codePoints().toArray();
        if (cps[0] == ' ' || cps[cps.length - 1] == ' ') {
            return NOT_ALLOWED; // not normalised
        }
        for (int cp : cps) {
            switch (cp) {
                case 0x034F, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x2800, 0x3164, 0xFFA0 -> {
                    return NOT_ALLOWED; // invisible fillers
                }
                default -> { }
            }
            switch (Character.getType(cp)) {
                case Character.CONTROL, Character.FORMAT, Character.UNASSIGNED, Character.SURROGATE,
                        Character.PRIVATE_USE, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> {
                    return NOT_ALLOWED;
                }
                case Character.SPACE_SEPARATOR -> {
                    if (cp != ' ') {
                        return NOT_ALLOWED;
                    }
                }
                case Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> { }
                default -> visible = true; // letters, digits, symbols, punctuation
            }
        }
        return visible ? null : NOT_ALLOWED;
    }

    static String descriptionProblem(String value) {
        if (value == null || value.isEmpty()) {
            return null;
        }
        if (value.codePointCount(0, value.length()) > MAX_DESCRIPTION) {
            return DESCRIPTION_TOO_LONG;
        }
        boolean allowed = value.codePoints().allMatch(cp -> switch (Character.getType(cp)) {
            case Character.CONTROL -> cp == '\n' || cp == '\t';
            case Character.FORMAT, Character.UNASSIGNED, Character.SURROGATE, Character.PRIVATE_USE,
                    Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> false;
            case Character.SPACE_SEPARATOR -> cp == ' ';
            default -> true;
        });
        return allowed ? null : DESCRIPTION_NOT_ALLOWED;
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
