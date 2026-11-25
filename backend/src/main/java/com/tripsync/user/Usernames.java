package com.tripsync.user;

import java.util.Optional;

/**
 * The single username rule set. Stateless; no logging; no input is ever echoed.
 *
 * <p>A CANONICAL username (what users.username stores, and what V6 enforces with CHECK constraints): only
 * ASCII {@code a-z 0-9 . _}, length {@value #MIN_LENGTH}..{@value #MAX_LENGTH}, at least one letter (so no
 * all-digit names), no leading or trailing {@code .}/{@code _}, and no two adjacent separators (any of
 * {@code .. __ ._ _.}). Equivalent to the database's {@code ^[a-z0-9]+([._][a-z0-9]+)*$} AND {@code [a-z]} AND
 * {@code char_length BETWEEN 3 AND 30}. There is no Unicode normalisation, no case folding of non-ASCII and no
 * lookalike/skeleton detection: every character outside the allowed ASCII set is simply illegal. Because only
 * ASCII is accepted, UTF-16 length equals code point count.
 *
 * <p>Two ways to accept input, kept apart on purpose:
 * <ul>
 *   <li>STRICT: {@link #check}, {@link #isCanonical}, {@link #parseCanonical}. The input must already be
 *       canonical; uppercase, whitespace and anything else is rejected, never converted.</li>
 *   <li>LENIENT: {@link #normalize}, {@link #parseLenient}. Strips ASCII whitespace (space, tab, LF, VT, FF, CR)
 *       from both ends, requires the rest to be entirely ASCII, then maps A-Z to a-z with an explicit ASCII
 *       mapping (never String.toLowerCase: the Kelvin sign U+212A and U+0130 must not become ASCII letters;
 *       they are non-ASCII and therefore rejected). A leading at-sign is NOT stripped here.</li>
 * </ul>
 */
public final class Usernames {

    public static final int MIN_LENGTH = 3;
    public static final int MAX_LENGTH = 30;

    /**
     * Why a value is not a canonical username. Callers map these to fixed messages; none carries input.
     * {@link #check} reports the FIRST that applies, in declaration order:
     * MISSING (null), ILLEGAL_CHARACTERS (anything outside a-z 0-9 . _, checked before length so a long
     * non-ASCII string is "illegal characters", not "accepted"), TOO_SHORT (includes empty), TOO_LONG,
     * LEADING_OR_TRAILING_SEPARATOR, CONSECUTIVE_SEPARATORS, NO_LETTER.
     */
    public enum Violation {
        MISSING,
        ILLEGAL_CHARACTERS,
        TOO_SHORT,
        TOO_LONG,
        LEADING_OR_TRAILING_SEPARATOR,
        CONSECUTIVE_SEPARATORS,
        NO_LETTER
    }

    private Usernames() {
    }

    /** The first rule the value breaks (see {@link Violation} for the order), or empty when canonical. */
    public static Optional<Violation> check(String value) {
        if (value == null) {
            return Optional.of(Violation.MISSING);
        }
        int length = value.length();
        boolean letter = false;
        for (int i = 0; i < length; i++) {
            char c = value.charAt(i);
            if (isLetter(c)) {
                letter = true;
            } else if (!isDigit(c) && !isSeparator(c)) {
                return Optional.of(Violation.ILLEGAL_CHARACTERS);
            }
        }
        if (length < MIN_LENGTH) {
            return Optional.of(Violation.TOO_SHORT);
        }
        if (length > MAX_LENGTH) {
            return Optional.of(Violation.TOO_LONG);
        }
        if (isSeparator(value.charAt(0)) || isSeparator(value.charAt(length - 1))) {
            return Optional.of(Violation.LEADING_OR_TRAILING_SEPARATOR);
        }
        for (int i = 1; i < length; i++) {
            if (isSeparator(value.charAt(i)) && isSeparator(value.charAt(i - 1))) {
                return Optional.of(Violation.CONSECUTIVE_SEPARATORS);
            }
        }
        return letter ? Optional.empty() : Optional.of(Violation.NO_LETTER);
    }

    public static boolean isCanonical(String value) {
        return check(value).isEmpty();
    }

    /** STRICT: the input must already be canonical; nothing is trimmed or converted. */
    public static Username parseCanonical(String value) {
        return new Username(value);
    }

    /**
     * LENIENT conversion only (no rule validation): trims ASCII whitespace at both ends, requires ASCII, folds
     * A-Z to a-z. The result may still be an invalid username; {@link #parseLenient} validates it.
     *
     * @throws InvalidUsernameException MISSING for null, ILLEGAL_CHARACTERS when the trimmed text is not ASCII
     */
    public static String normalize(String raw) {
        if (raw == null) {
            throw new InvalidUsernameException(Violation.MISSING);
        }
        String trimmed = trimAscii(raw);
        StringBuilder folded = new StringBuilder(trimmed.length());
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c > 0x7F) {
                throw new InvalidUsernameException(Violation.ILLEGAL_CHARACTERS);
            }
            folded.append(c >= 'A' && c <= 'Z' ? (char) (c + ('a' - 'A')) : c);
        }
        return folded.toString();
    }

    /** LENIENT: {@link #normalize} followed by the canonical rules. */
    public static Username parseLenient(String raw) {
        return new Username(normalize(raw));
    }

    /** ASCII trim (same set as {@link #normalize}); also used for reserved-name resource lines. */
    static String trimAscii(String s) {
        int start = 0;
        int end = s.length();
        while (start < end && isAsciiWhitespace(s.charAt(start))) {
            start++;
        }
        while (end > start && isAsciiWhitespace(s.charAt(end - 1))) {
            end--;
        }
        return s.substring(start, end);
    }

    private static boolean isAsciiWhitespace(char c) {
        return c == ' ' || (c >= '\t' && c <= '\r');
    }

    private static boolean isLetter(char c) {
        return c >= 'a' && c <= 'z';
    }

    private static boolean isDigit(char c) {
        return c >= '0' && c <= '9';
    }

    private static boolean isSeparator(char c) {
        return c == '.' || c == '_';
    }
}
