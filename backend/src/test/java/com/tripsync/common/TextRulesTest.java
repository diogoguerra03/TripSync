package com.tripsync.common;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The shared text rules. How trips apply them is covered by the trip tests. */
class TextRulesTest {

    private static final String LINE_REFUSED = "contains characters that are not allowed or has no visible character";
    private static final String MULTILINE_REFUSED = "contains characters that are not allowed";

    @Test
    void sanitisingKeepsWordsApartRemovesWhatALineMayNotHoldAndCutsAtCodePoints() {
        assertThat(TextRules.sanitizeLine("Rua\nAugusta\t24\u2028Lisboa\u00A0 \r\n PT", 100))
                .isEqualTo("Rua Augusta 24 Lisboa PT");
        // zero width, control, invisible fillers, private use, a lone surrogate
        assertThat(TextRules.sanitizeLine("a\u200Bb\u0007c\u2800d\u3164e\uE000f\uD800g", 100)).isEqualTo("abcdefg");
        assertThat(TextRules.sanitizeLine("\uD83D\uDE00\uD83D\uDE00 x", 3)).isEqualTo("\uD83D\uDE00\uD83D\uDE00");
        assertThat(TextRules.sanitizeLine("abc", 3)).isEqualTo("abc");
        for (String nothing : new String[] {null, "", "  ", "\u200B", "\u2800\u3164", "\u0301"}) {
            assertThat(TextRules.sanitizeLine(nothing, 10)).isNull();
        }
    }

    @Test
    void aLineTurnsEverySpaceSeparatorIntoASpaceAndStripsTheEnds() {
        assertThat(TextRules.normalizeLine("\u00A0 Caf\u00E9\u202Fde\u3000Paris\u2003 ")).isEqualTo("Caf\u00E9 de Paris");
        assertThat(TextRules.normalizeLine("  ")).isEmpty();
        assertThat(TextRules.normalizeLine(null)).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "   ", "\t", "\n", "\r\n", "\u00A0", "\u202F\u3000 ", " \t\n "})
    void blankOptionalTextBecomesNull(String blank) {
        assertThat(TextRules.normalizeOptionalLine(blank)).isNull();
        assertThat(TextRules.normalizeMultiline(blank)).isNull();
    }

    @Test
    void optionalTextThatIsNotBlankIsNormalisedAndKept() {
        assertThat(TextRules.normalizeOptionalLine(null)).isNull();
        assertThat(TextRules.normalizeOptionalLine(" Via\u00A0Roma 1 ")).isEqualTo("Via Roma 1");
        assertThat(TextRules.normalizeMultiline(null)).isNull();
        assertThat(TextRules.normalizeMultiline(" a\r\nb\rc\u00A0d ")).isEqualTo("a\nb\nc d");
    }

    @Test
    void theCallerDecidesTheLengthWhichIsCountedInCodePoints() {
        String face = "\uD83D\uDE00";
        for (int max : new int[] {100, 300, 2000}) {
            assertThat(TextRules.lineProblem("x".repeat(max), max)).isNull();
            assertThat(TextRules.lineProblem(face.repeat(max), max)).isNull();
            assertThat(TextRules.lineProblem("x".repeat(max + 1), max))
                    .isEqualTo("must be at most " + max + " characters");
            assertThat(TextRules.multilineProblem(face.repeat(max), max)).isNull();
            assertThat(TextRules.multilineProblem("x".repeat(max + 1), max))
                    .isEqualTo("must be at most " + max + " characters");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"a\tb", "a\nb", "a\u0000", "a\u200Bb", "a\u202Eb", "a\uFEFF", "a\u2028b", "a\uE000",
        "a\uD800",
        "a\u034F", "a\u115F", "a\u1160", "a\u17B4", "a\u17B5", "a\u3164", "a\u2800", "a\uFFA0",
        "a\u00A0b", " a", "a ", "\u0301", "a\u200Db"})
    void aLineRefusesControlsInvisiblesUnnormalisedSpacesAndMarksAlone(String value) {
        assertThat(TextRules.lineProblem(value, 100)).isEqualTo(LINE_REFUSED);
    }

    @ParameterizedTest
    @ValueSource(strings = {"a", "7", "!", "Caf\u00E9 de Paris", "e\u0301", "\u6771\u4EAC", "\uD83D\uDE00"})
    void aLineAcceptsAnythingVisible(String value) {
        assertThat(TextRules.lineProblem(value, 100)).isNull();
    }

    @Test
    void multilineTextAllowsNewlinesAndTabsAndRefusesTheRest() {
        assertThat(TextRules.multilineProblem("a\n\tb", 100)).isNull();
        for (String bad : new String[] {"a\rb", "a\u0000", "a\u200Bb", "a\u00A0b", "a\u2029b", "a\uD800"}) {
            assertThat(TextRules.multilineProblem(bad, 100)).isEqualTo(MULTILINE_REFUSED);
        }
    }

    @Test
    void absentValuesHaveNoProblemAndMessagesNeverRepeatTheValue() {
        assertThat(TextRules.lineProblem(null, 1)).isNull();
        assertThat(TextRules.lineProblem("", 1)).isNull();
        assertThat(TextRules.multilineProblem(null, 1)).isNull();
        assertThat(TextRules.multilineProblem("", 1)).isNull();
        assertThat(TextRules.lineProblem("secret-value", 3)).doesNotContain("secret");
    }
}
