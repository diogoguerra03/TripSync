package com.tripsync.common;

/**
 * Normalisation and character rules for free text typed by users, shared by the features that store it. Messages
 * are generic and never contain the value. Lengths are the caller's decision and are counted in code points
 * (the database counts characters, so a value within {@code max} always fits {@code varchar(max)}). User display
 * names have their own, different rules and do not use this class.
 *
 * <p>A "line" (a name, a place, an address): every Unicode space separator (NBSP, U+202F, U+3000...) becomes
 * U+0020, then the ends are stripped. Valid: at most {@code max} code points, at least one letter, digit, symbol
 * or punctuation code point, and no control (so no tab/newline), format (zero-width, bidi, BOM, soft hyphen,
 * tags...), unassigned (as known by the running JDK), private-use, line/paragraph separator or unpaired surrogate
 * code point, and none of a few invisible filler letters. Format characters include ZWJ/ZWNJ, so ZWJ emoji
 * sequences and Persian ZWNJ spellings are not accepted in a line.
 *
 * <p>"Multiline" text (a description): CRLF and CR become LF, space separators become U+0020, the ends are
 * stripped and a blank value becomes null. Valid: at most {@code max} code points; newline and tab are the only
 * control characters allowed; the other character categories refused in a line are refused too. Unlike a line, it
 * does not refuse the invisible filler letters and does not require a visible character.
 */
public final class TextRules {

    private static final String LINE_NOT_ALLOWED = "contains characters that are not allowed or has no visible character";
    private static final String MULTILINE_NOT_ALLOWED = "contains characters that are not allowed";

    private TextRules() {
    }

    // ---- normalisation (null stays null)

    /** A blank value becomes the empty string, so that a required field can be told it is blank. */
    public static String normalizeLine(String raw) {
        return raw == null ? null : spaces(raw).strip();
    }

    /** {@link #normalizeLine} for an optional field: a blank value is no value (null). */
    public static String normalizeOptionalLine(String raw) {
        String s = normalizeLine(raw);
        return s == null || s.isEmpty() ? null : s;
    }

    /** Blank becomes null: multiline text is optional wherever it is used, an empty one is "none". */
    public static String normalizeMultiline(String raw) {
        if (raw == null) {
            return null;
        }
        String s = spaces(raw.replace("\r\n", "\n").replace('\r', '\n')).strip();
        return s.isEmpty() ? null : s;
    }

    /**
     * Text from an outside source, made into a line that {@link #lineProblem} accepts: what a line may not contain
     * is removed (line breaks, tabs and separators become a space), runs of spaces become one, and it is cut at
     * {@code max} code points. The same input always gives the same result. For suggestions only: what a user types
     * is refused, never rewritten, and neither is anything that must stay exact (identifiers, credits).
     *
     * @return the line, or null when nothing acceptable is left
     */
    public static String sanitizeLine(String raw, int max) {
        if (raw == null) {
            return null;
        }
        StringBuilder kept = new StringBuilder();
        raw.codePoints().forEach(cp -> {
            int type = Character.getType(cp);
            boolean space = type == Character.SPACE_SEPARATOR || type == Character.LINE_SEPARATOR
                    || type == Character.PARAGRAPH_SEPARATOR || (cp < 0x80 && Character.isWhitespace(cp));
            if (space) {
                if (!kept.isEmpty() && kept.charAt(kept.length() - 1) != ' ') {
                    kept.append(' ');
                }
            } else if (!isInvisibleFiller(cp) && !isForbidden(type)) {
                kept.appendCodePoint(cp);
            }
        });
        String line = kept.toString().strip();
        if (line.codePointCount(0, line.length()) > max) {
            line = line.substring(0, line.offsetByCodePoints(0, max)).strip();
        }
        return line.isEmpty() || lineProblem(line, max) != null ? null : line;
    }

    private static boolean isInvisibleFiller(int cp) {
        return switch (cp) {
            case 0x034F, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x2800, 0x3164, 0xFFA0 -> true;
            default -> false;
        };
    }

    private static boolean isForbidden(int type) {
        return type == Character.CONTROL || type == Character.FORMAT || type == Character.UNASSIGNED
                || type == Character.SURROGATE || type == Character.PRIVATE_USE;
    }

    private static String spaces(String raw) {
        StringBuilder sb = new StringBuilder(raw.length());
        raw.codePoints().forEach(cp ->
                sb.appendCodePoint(Character.getType(cp) == Character.SPACE_SEPARATOR ? ' ' : cp));
        return sb.toString();
    }

    // ---- rules, for normalised values: null when valid (or empty/null, which required/optional handle)

    public static String lineProblem(String value, int max) {
        if (value == null || value.isEmpty()) {
            return null;
        }
        if (value.codePointCount(0, value.length()) > max) {
            return tooLong(max);
        }
        boolean visible = false;
        int[] cps = value.codePoints().toArray();
        if (cps[0] == ' ' || cps[cps.length - 1] == ' ') {
            return LINE_NOT_ALLOWED; // not normalised
        }
        for (int cp : cps) {
            switch (cp) {
                case 0x034F, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x2800, 0x3164, 0xFFA0 -> {
                    return LINE_NOT_ALLOWED; // invisible fillers
                }
                default -> { }
            }
            switch (Character.getType(cp)) {
                case Character.CONTROL, Character.FORMAT, Character.UNASSIGNED, Character.SURROGATE,
                        Character.PRIVATE_USE, Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> {
                    return LINE_NOT_ALLOWED;
                }
                case Character.SPACE_SEPARATOR -> {
                    if (cp != ' ') {
                        return LINE_NOT_ALLOWED;
                    }
                }
                case Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> { }
                default -> visible = true; // letters, digits, symbols, punctuation
            }
        }
        return visible ? null : LINE_NOT_ALLOWED;
    }

    public static String multilineProblem(String value, int max) {
        if (value == null || value.isEmpty()) {
            return null;
        }
        if (value.codePointCount(0, value.length()) > max) {
            return tooLong(max);
        }
        boolean allowed = value.codePoints().allMatch(cp -> switch (Character.getType(cp)) {
            case Character.CONTROL -> cp == '\n' || cp == '\t';
            case Character.FORMAT, Character.UNASSIGNED, Character.SURROGATE, Character.PRIVATE_USE,
                    Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> false;
            case Character.SPACE_SEPARATOR -> cp == ' ';
            default -> true;
        });
        return allowed ? null : MULTILINE_NOT_ALLOWED;
    }

    private static String tooLong(int max) {
        return "must be at most " + max + " characters";
    }
}
