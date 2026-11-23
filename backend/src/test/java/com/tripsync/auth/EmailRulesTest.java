package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.text.Normalizer;
import org.junit.jupiter.api.Test;

class EmailRulesTest {

    @Test
    void stripsLowerCasesAndComposes() {
        assertThat(EmailRules.normalizeOrNull("  Alice@Example.COM ")).isEqualTo("alice@example.com");
        // decomposed e + combining acute becomes the single precomposed code point
        assertThat(EmailRules.normalizeOrNull("José@Example.com")).isEqualTo("josé@example.com");
    }

    @Test
    void resultIsAlwaysNfcEvenAfterLowerCasing() {
        // U+0130 lower-cases to i + U+0307; the result must still be NFC. Every code point is tried.
        assertThat(Normalizer.isNormalized(EmailRules.normalizeOrNull("İ@example.com"), Normalizer.Form.NFC))
                .isTrue();
        for (int cp = 0x20; cp <= 0x10FFFF; cp++) {
            if (!Character.isValidCodePoint(cp) || Character.isSurrogate((char) cp) && cp <= 0xFFFF) {
                continue;
            }
            String result = EmailRules.normalizeOrNull("a" + new String(Character.toChars(cp)) + "@example.com");
            if (result != null) {
                assertThat(Normalizer.isNormalized(result, Normalizer.Form.NFC)).as("U+%04X", cp).isTrue();
            }
        }
    }

    @Test
    void unusableValuesAreNull() {
        assertThat(EmailRules.normalizeOrNull(null)).isNull();
        assertThat(EmailRules.normalizeOrNull(" ")).isNull();
        assertThat(EmailRules.normalizeOrNull("no-at")).isNull();
        assertThat(EmailRules.normalizeOrNull("a@b@c")).isNull();
    }
}
