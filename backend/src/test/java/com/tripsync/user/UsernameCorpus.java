package com.tripsync.user;

import com.tripsync.user.Usernames.Violation;
import java.util.ArrayList;
import java.util.List;

/**
 * One corpus of username samples shared by UsernamesTest (Java rules) and UsernamesSchemaTest (database CHECK
 * constraints), so any divergence between the two fails a test. Never contains null or U+0000 (PostgreSQL
 * cannot store NUL) or unpaired surrogates. {@code violation == null} means canonical (valid).
 */
final class UsernameCorpus {

    record Sample(String value, Violation violation) {
        boolean valid() {
            return violation == null;
        }

        @Override
        public String toString() {
            // escaped, so failures stay readable (these are static test samples, not user data)
            StringBuilder sb = new StringBuilder();
            value.codePoints().forEach(cp -> sb.append(cp >= 0x20 && cp < 0x7F ? String.valueOf((char) cp)
                    : String.format("\\u{%X}", cp)));
            return "'" + sb + "' -> " + (violation == null ? "valid" : violation);
        }
    }

    static final String THIRTY = "a1.b2_c3.d4_e5.f6_g7.h8_i9.j0x";

    static final List<Sample> ALL = build();

    private UsernameCorpus() {
    }

    private static List<Sample> build() {
        List<Sample> l = new ArrayList<>();
        // ---- valid
        for (String v : new String[] {"bob", "diogo123", "diogo_guerra", "diogo.guerra", "a1b", "a.b", "a_1", "1a1", "12a",
            "a0123456789012345678901234567", THIRTY, "a".repeat(30), "abc", "z9z", "a.b.c.d", "a_b_c"}) {
            l.add(new Sample(v, null));
        }
        // ---- too short (empty included)
        for (String v : new String[] {"", "a", "ab", "a1", "1", "12", "..", "_a", "-"}) {
            l.add(new Sample(v, v.equals("-") ? Violation.ILLEGAL_CHARACTERS : Violation.TOO_SHORT));
        }
        // ---- too long
        for (String v : new String[] {"a".repeat(31), THIRTY + "y", "a".repeat(100), "1".repeat(31)}) {
            l.add(new Sample(v, Violation.TOO_LONG));
        }
        // ---- no letter
        for (String v : new String[] {"123", "12345678", "1_2", "1.2.3", "1".repeat(30), "007"}) {
            l.add(new Sample(v, Violation.NO_LETTER));
        }
        // ---- leading / trailing separator
        for (String v : new String[] {".ab", "_ab", "ab.", "ab_", "._a", "..a", "a..", ".a.", "___", "_1_", "a1_"}) {
            l.add(new Sample(v, Violation.LEADING_OR_TRAILING_SEPARATOR));
        }
        // ---- consecutive separators
        for (String v : new String[] {"a..b", "a__b", "a._b", "a_.b", "a...b", "1..1"}) {
            l.add(new Sample(v, Violation.CONSECUTIVE_SEPARATORS));
        }
        // ---- illegal characters
        String[] illegal = {
            "Bob", "BOB", "bOb", "abC", "Admin",
            "josé", "josé", "ééé", "é".repeat(30), "é".repeat(31),
            "Kelvin", "keKvin", "kelvinK", "İstanbul", "i̇stanbul", "ıstanbul", "bobİ",
            "ａｂｃ", "abｃ", "аbc", "αbc",
            "ab​c", "ab‌c", "ab‍c", "﻿abc", "abc﻿", "⁠abc",
            "‮abc", "abc‮", "‏abc", "‎abc", "⁦abc",
            "ab😀", "😀😀😀",
            " bob", "bob ", "bo b", "bob\t", "\tbob", "bob\n", "\nbob", "bo\nb", "bob\r", "bob\r\n", "abc\n", "abc\u000B",
            "bo b", "bob ", " bob", "bob　", "bo　b", "bob ", "bob\u0085", "bob ",
            "a-b", "a@b", "@bob", "a b", "a+b", "a/b", "a\\b", "a:b", "a,b", "a'b", "a\"b", "a%b", "a$b", "a^b", "a#b",
            "a*b", "a(b", "a;b", "a~b", "a\u007Fb", "a\u0001b"
        };
        for (String v : illegal) {
            l.add(new Sample(v, Violation.ILLEGAL_CHARACTERS));
        }
        return List.copyOf(l);
    }
}
