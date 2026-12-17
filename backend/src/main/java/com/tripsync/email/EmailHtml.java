package com.tripsync.email;

/** HTML and text hygiene for email content. Every dynamic value goes through {@link #escape} or {@link #oneLine}. */
final class EmailHtml {

    private EmailHtml() {
    }

    /** Escapes text for an HTML text node or a double-quoted attribute. Control characters are dropped first. */
    static String escape(String value) {
        String clean = oneLine(value);
        StringBuilder out = new StringBuilder(clean.length() + 16);
        for (int i = 0; i < clean.length(); i++) {
            char c = clean.charAt(i);
            switch (c) {
                case '&' -> out.append("&amp;");
                case '<' -> out.append("&lt;");
                case '>' -> out.append("&gt;");
                case '"' -> out.append("&quot;");
                case '\'' -> out.append("&#39;");
                case '`' -> out.append("&#96;");
                default -> out.append(c);
            }
        }
        return out.toString();
    }

    /**
     * User-controlled text reduced to one line: control characters, line and paragraph separators and the Unicode
     * bidirectional overrides become spaces (they would break a header, a line of the text part or the visual order),
     * runs of whitespace collapse, and the result is trimmed and cut at {@code max} code points.
     */
    static String oneLine(String value) {
        return oneLine(value, 200);
    }

    static String oneLine(String value, int max) {
        if (value == null) {
            return "";
        }
        StringBuilder out = new StringBuilder(value.length());
        boolean space = true;
        int count = 0;
        for (int i = 0; i < value.length() && count < max; ) {
            int cp = value.codePointAt(i);
            i += Character.charCount(cp);
            boolean blank = Character.isISOControl(cp) || Character.isWhitespace(cp) || Character.isSpaceChar(cp)
                    || cp == 0x2028 || cp == 0x2029 || (cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2066 && cp <= 0x2069)
                    || cp == 0x200B || cp == 0x200E || cp == 0x200F || cp == 0xFEFF;
            if (blank) {
                if (!space) {
                    out.append(' ');
                    count++;
                }
                space = true;
            } else {
                out.appendCodePoint(cp);
                count++;
                space = false;
            }
        }
        return out.toString().strip();
    }
}
