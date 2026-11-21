package com.tripsync.user;

import java.lang.Character.UnicodeScript;
import java.util.EnumSet;
import java.util.Set;

/**
 * The single display-name rule, used for PATCH input and for names derived from token claims.
 *
 * <p>Normalisation ({@link #normalize}): every Unicode space separator (NBSP, U+202F, U+2000-200A,
 * U+3000...) becomes U+0020, then the ends are stripped. Interior runs are not collapsed. The
 * normalised value is what is validated, stored and returned. A valid name has 1..100 code points
 * (PostgreSQL varchar(100) counts characters, so 100 code points always fit), at least one letter,
 * digit, symbol or punctuation code point, and none of the following.
 *
 * <p>Rejected: control characters (so tab/newline/NUL inside a name), line/paragraph separators,
 * unpaired surrogates, private-use and unassigned code points (as known by the running JDK's Unicode
 * version; later emoji are rejected until the JDK is upgraded), a few invisible fillers (U+034F CGJ,
 * Hangul fillers U+115F/1160/3164/FFA0, Khmer inherent vowels U+17B4/17B5, braille blank U+2800: they
 * render as nothing but are not format characters), and every format character (Cf: zero-width space,
 * bidi controls, BOM, soft hyphen, word joiner, tag characters...) except the joiners below.
 *
 * <p>Tag characters (U+E0000..E007F) are all rejected, which is also what stops "ASCII smuggling" in
 * invisible tag sequences. Trade-off: England/Scotland/Wales subdivision flags (black flag + tags) are
 * not accepted; regional-indicator flags such as the Portuguese one stay valid.
 *
 * <p>ZWJ/ZWNJ (U+200D/200C) are allowed only directly between two non-format code points and when
 * both are emoji (emoji, skin-tone modifier or VS16), or both are letters/marks of the same script from
 * a short allow-list of scripts that use joiners (Arabic, Syriac, Indic, Sinhala, Khmer, Myanmar; see
 * JOINER_SCRIPTS). Inherited/Common marks (U+0301, harakat) take the script of their base letter, and a
 * mark with its own script must match its base, so a Latin letter with Devanagari marks is rejected.
 * That keeps emoji families, Persian ZWNJ and Indic conjuncts while other text cannot hide joiners.
 *
 * <p>Variation selectors: VS15/VS16 only directly after an emoji code point (or a keycap base 0-9 # *
 * followed by U+20E3); an ideographic selector (U+E0100..E01EF) only directly after a Han character;
 * all others (including Mongolian FVS U+180B-180D, 180F) are rejected. Because the base must itself
 * be a base, at most one selector follows it.
 *
 * <p>Combining marks (Mn/Mc/Me): not at the start or after a space, and at most {@value #MAX_MARKS} in
 * a row. Real names need at most 3-4 (decomposed Vietnamese 2, Thai 2-3, Arabic with harakat 3,
 * Devanagari 2-3, Tibetan stacks up to 4-5); 5 leaves headroom while stopping zalgo text.
 *
 * <p>Validation is one linear pass over the code points (plus one to count them).
 */
final class DisplayNames {

    static final int MAX_CODE_POINTS = 100;
    static final int MAX_MARKS = 5;
    /** Claims longer than this (UTF-16 units) are skipped before any processing. */
    static final int MAX_CLAIM_UNITS = 1000;
    static final String TOO_LONG = "must be at most " + MAX_CODE_POINTS + " characters";
    static final String NOT_ALLOWED = "contains characters that are not allowed or has no visible character";

    /**
     * Scripts where ZWJ/ZWNJ change shaping: Arabic (Persian/Urdu ZWNJ) and Syriac (cursive joining), and
     * the Brahmic scripts that use them around virama conjuncts (Indic, Sinhala, Khmer, Myanmar). Not
     * listed on purpose: Latin/Cyrillic/Greek, Han/Kana/Hangul, Thai/Lao, Hebrew, Armenian, Georgian
     * (no joiner semantics), and Thaana, Mongolian, Adlam (joiners exist but are not needed for names).
     */
    private static final Set<UnicodeScript> JOINER_SCRIPTS = EnumSet.of(
            UnicodeScript.ARABIC, UnicodeScript.SYRIAC, UnicodeScript.DEVANAGARI, UnicodeScript.BENGALI,
            UnicodeScript.GURMUKHI, UnicodeScript.GUJARATI, UnicodeScript.ORIYA, UnicodeScript.TAMIL,
            UnicodeScript.TELUGU, UnicodeScript.KANNADA, UnicodeScript.MALAYALAM, UnicodeScript.SINHALA,
            UnicodeScript.KHMER, UnicodeScript.MYANMAR);

    private static final int ZWNJ = 0x200C;
    private static final int ZWJ = 0x200D;
    private static final int VS15 = 0xFE0E;
    private static final int VS16 = 0xFE0F;
    private static final int KEYCAP = 0x20E3;

    private DisplayNames() {
    }

    /** Space separators to U+0020, then strip. Null stays null. */
    static String normalize(String raw) {
        if (raw == null) {
            return null;
        }
        StringBuilder sb = new StringBuilder(raw.length());
        raw.codePoints().forEach(cp ->
                sb.appendCodePoint(Character.getType(cp) == Character.SPACE_SEPARATOR ? ' ' : cp));
        return sb.toString().strip();
    }

    /** Null when the (already normalised) name is valid, otherwise a generic, value-free reason. */
    static String problem(String name) {
        if (name == null || name.isEmpty()) {
            return "must not be blank";
        }
        if (name.codePointCount(0, name.length()) > MAX_CODE_POINTS) {
            return TOO_LONG;
        }
        return isValid(name.codePoints().toArray()) ? null : NOT_ALLOWED;
    }

    /**
     * Turns a token claim into a storable name, or null if the claim is unusable (the next candidate is
     * tried). Raw values over {@value #MAX_CLAIM_UNITS} UTF-16 units are skipped untouched. Otherwise:
     * normalise, truncate to 100 code points on a code-point boundary, strip, validate. If a truncated
     * value is invalid because the cut dangled a joiner or half a keycap, up to two code points are
     * trimmed back; anything still invalid is skipped, never repaired.
     */
    static String fromClaim(String raw) {
        if (raw == null || raw.length() > MAX_CLAIM_UNITS) {
            return null;
        }
        String s = normalize(raw);
        boolean truncated = s.codePointCount(0, s.length()) > MAX_CODE_POINTS;
        if (truncated) {
            s = s.substring(0, s.offsetByCodePoints(0, MAX_CODE_POINTS)).strip();
        }
        for (int trims = 0; !s.isEmpty(); trims++) {
            if (problem(s) == null) {
                return s;
            }
            if (!truncated || trims == 2) {
                return null;
            }
            s = s.substring(0, s.offsetByCodePoints(s.length(), -1)).strip();
        }
        return null;
    }

    private static boolean isValid(int[] cps) {
        int n = cps.length;
        if (cps[0] == ' ' || cps[n - 1] == ' ') {
            return false; // not normalised
        }
        boolean visible = false;
        int marks = 0; // consecutive combining marks (joiners do not reset the run)
        for (int i = 0; i < n; i++) {
            int cp = cps[i];
            switch (cp) {
                case 0x034F, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x2800, 0x3164, 0xFFA0 -> {
                    return false; // invisible fillers
                }
                default -> { }
            }
            switch (Character.getType(cp)) {
                case Character.CONTROL, Character.UNASSIGNED, Character.SURROGATE, Character.PRIVATE_USE,
                        Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> {
                    return false;
                }
                case Character.SPACE_SEPARATOR -> {
                    if (cp != ' ') {
                        return false;
                    }
                    marks = 0;
                }
                case Character.FORMAT -> {
                    if (!joinerAllowed(cps, i)) {
                        return false;
                    }
                }
                case Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> {
                    if (i == 0 || cps[i - 1] == ' ' || ++marks > MAX_MARKS || !markAllowed(cps, i)) {
                        return false;
                    }
                }
                default -> { // letters, digits, symbols, punctuation
                    visible = true;
                    marks = 0;
                }
            }
        }
        return visible;
    }

    private static boolean joinerAllowed(int[] cps, int i) {
        int cp = cps[i];
        if ((cp != ZWJ && cp != ZWNJ) || i == 0 || i + 1 == cps.length) {
            return false;
        }
        int left = cps[i - 1];
        int right = cps[i + 1];
        if (emojiish(left) && emojiish(right)) {
            return true;
        }
        UnicodeScript script = clusterScript(cps, i - 1);
        return script != null && JOINER_SCRIPTS.contains(script) && script == rightScript(cps, i + 1, script);
    }

    /**
     * Script of the letter (plus its marks) that ends at index i, or null if it is not a letter/mark
     * cluster of one script. Marks of script Inherited/Common (U+0301, Arabic harakat) take the script of
     * the nearest preceding base letter; a mark with its own script must agree with that base.
     */
    private static UnicodeScript clusterScript(int[] cps, int i) {
        UnicodeScript own = null; // the concrete script shared by every mark seen so far
        for (int j = i; j >= 0; j--) {
            int cp = cps[j];
            UnicodeScript s = UnicodeScript.of(cp);
            if (isMark(cp)) {
                if (concrete(s)) {
                    if (own != null && own != s) {
                        return null; // two marks of different scripts
                    }
                    own = s;
                }
            } else {
                return Character.isLetter(cp) && (own == null || own == s) ? s : null;
            }
        }
        return null; // marks with no base letter
    }

    /**
     * Script of the cluster starting at index i (right of a joiner): a letter or mark plus the marks that
     * follow it. An Inherited/Common first mark attaches to the left cluster. Every mark with a concrete
     * script must agree with the cluster script, otherwise null.
     */
    private static UnicodeScript rightScript(int[] cps, int i, UnicodeScript left) {
        int cp = cps[i];
        UnicodeScript s = UnicodeScript.of(cp);
        UnicodeScript result;
        if (isMark(cp)) {
            result = concrete(s) ? s : left;
        } else if (Character.isLetter(cp)) {
            result = s;
        } else {
            return null;
        }
        for (int j = i + 1; j < cps.length && isMark(cps[j]); j++) {
            UnicodeScript m = UnicodeScript.of(cps[j]);
            if (concrete(m) && m != result) {
                return null;
            }
        }
        return result;
    }

    private static boolean concrete(UnicodeScript s) {
        return s != UnicodeScript.INHERITED && s != UnicodeScript.COMMON;
    }

    private static boolean isMark(int cp) {
        int type = Character.getType(cp);
        return type == Character.NON_SPACING_MARK || type == Character.COMBINING_SPACING_MARK
                || type == Character.ENCLOSING_MARK;
    }

    private static boolean markAllowed(int[] cps, int i) {
        int cp = cps[i];
        int prev = cps[i - 1];
        if (cp == VS15 || cp == VS16) {
            boolean keycap = isKeycapBase(prev) && i + 1 < cps.length && cps[i + 1] == KEYCAP;
            return emojiBase(prev) || keycap;
        }
        if (cp >= 0xE0100 && cp <= 0xE01EF) {
            return UnicodeScript.of(prev) == UnicodeScript.HAN;
        }
        // other variation selectors: Mongolian FVS and VS1-14
        return !((cp >= 0xFE00 && cp <= 0xFE0D) || (cp >= 0x180B && cp <= 0x180D) || cp == 0x180F);
    }

    private static boolean emojiBase(int cp) {
        return cp >= 0x80 && Character.isEmoji(cp); // ASCII digits, # and * are "emoji" only as keycap bases
    }

    private static boolean emojiish(int cp) {
        return cp == VS16 || emojiBase(cp) || Character.isEmojiModifier(cp);
    }

    private static boolean isKeycapBase(int cp) {
        return (cp >= '0' && cp <= '9') || cp == '#' || cp == '*';
    }

}
