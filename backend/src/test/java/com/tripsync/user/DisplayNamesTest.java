package com.tripsync.user;

import static com.tripsync.user.NameSamples.GRINNING;
import static com.tripsync.user.NameSamples.cps;
import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

class DisplayNamesTest {

    @ParameterizedTest(name = "valid: {0}")
    @MethodSource("com.tripsync.user.NameSamples#valid")
    void validNamesAreAccepted(String label, String name) {
        assertThat(DisplayNames.normalize(name)).isEqualTo(name);
        assertThat(DisplayNames.problem(name)).isNull();
        assertThat(DisplayNames.fromClaim(name)).isEqualTo(name);
    }

    @ParameterizedTest(name = "invalid: {0}")
    @MethodSource("com.tripsync.user.NameSamples#invalid")
    void invalidNamesAreRejected(String label, String name) {
        assertThat(DisplayNames.problem(DisplayNames.normalize(name))).isNotNull();
    }

    @ParameterizedTest(name = "joiner is the only problem: {0}")
    @MethodSource("com.tripsync.user.NameSamples#joinerRejected")
    void joinerRejectionsAreNotVacuous(String label, String name) {
        String withoutJoiners = name.replace("\u200d", "").replace("\u200c", "");
        assertThat(DisplayNames.problem(DisplayNames.normalize(withoutJoiners))).isNull();
    }

    @ParameterizedTest(name = "claim skipped: {0}")
    @MethodSource("com.tripsync.user.NameSamples#invalid")
    void invalidClaimsAreSkippedNotRepaired(String label, String claim) {
        // over-long values are the exception: claims are truncated (here to a valid prefix) rather than skipped
        if (label.startsWith("101")) {
            assertThat(DisplayNames.fromClaim(claim)).isNotNull();
        } else {
            assertThat(DisplayNames.fromClaim(claim)).isNull();
        }
    }

    // ---- normalisation

    @Test
    void everySpaceSeparatorBecomesAPlainSpaceThenEndsAreStripped() {
        assertThat(DisplayNames.normalize(" José\u00a0Silva\u00a0 ")).isEqualTo("José Silva");
        assertThat(DisplayNames.normalize("\u3000A\u202fB\u2003C\u2009D\u2000E\u200aF\u3000")).isEqualTo("A B C D E F");
        assertThat(DisplayNames.normalize("A\u00a0\u00a0B")).isEqualTo("A  B"); // interior runs are kept
        assertThat(DisplayNames.normalize("\t\n Ana \r")).isEqualTo("Ana");
        assertThat(DisplayNames.normalize("\u00a0\u202f\u3000")).isEmpty();
        assertThat(DisplayNames.normalize(null)).isNull();
    }

    @Test
    void nonBreakingSpaceInTheMiddleIsAcceptedAsAnOrdinarySpace() {
        assertThat(DisplayNames.fromClaim("Ana\u00a0Silva")).isEqualTo("Ana Silva");
        assertThat(DisplayNames.problem(DisplayNames.normalize("Ana\u00a0Silva"))).isNull();
    }

    @Test
    void problemRequiresANormalisedValue() {
        assertThat(DisplayNames.problem(" Ana")).isNotNull();
        assertThat(DisplayNames.problem("Ana ")).isNotNull();
        assertThat(DisplayNames.problem("Ana\u00a0")).isNotNull();
        assertThat(DisplayNames.problem("")).isNotNull();
        assertThat(DisplayNames.problem(null)).isNotNull();
    }

    @Test
    void problemMessagesAreGenericAndDistinguishLength() {
        assertThat(DisplayNames.problem("a".repeat(101))).isEqualTo(DisplayNames.TOO_LONG);
        assertThat(DisplayNames.problem("A\u0000B")).isEqualTo(DisplayNames.NOT_ALLOWED);
        assertThat(DisplayNames.problem("A\u0000B")).doesNotContain("A", "\u0000");
    }

    @Test
    void oneHundredCodePointsAcceptedAndOneHundredOneRejected() {
        assertThat(DisplayNames.problem(GRINNING.repeat(100))).isNull();
        assertThat(DisplayNames.problem(GRINNING.repeat(101))).isEqualTo(DisplayNames.TOO_LONG);
    }

    // ---- claims

    @ParameterizedTest
    @ValueSource(strings = {"", " ", "   ", "\t\n", "\u00a0", "\u00a0\u202f"})
    void blankClaimsAreSkipped(String claim) {
        assertThat(DisplayNames.fromClaim(claim)).isNull();
        assertThat(DisplayNames.fromClaim(null)).isNull();
    }

    @Test
    void claimIsNormalised() {
        assertThat(DisplayNames.fromClaim("  Ana María \t")).isEqualTo("Ana María");
        assertThat(DisplayNames.fromClaim("\u00a0Ana\u3000")).isEqualTo("Ana");
    }

    @Test
    void claimIsTruncatedTo100CodePointsWithoutSplittingSurrogates() {
        String result = DisplayNames.fromClaim(GRINNING.repeat(120));
        assertThat(result).isEqualTo(GRINNING.repeat(100));
        assertThat(result.codePointCount(0, result.length())).isEqualTo(100);
        assertThat(DisplayNames.fromClaim("b".repeat(150))).isEqualTo("b".repeat(100));
    }

    @Test
    void truncationThenStripsTrailingSpaces() {
        assertThat(DisplayNames.fromClaim("c".repeat(99) + " dddd")).isEqualTo("c".repeat(99));
    }

    @Test
    void truncationLeavingADanglingZwjTrimsBackToTheLastValidBoundary() {
        // 101 code points; cutting after 100 leaves the ZWJ dangling, so it is trimmed away
        String claim = GRINNING.repeat(99) + cps(0x200D) + GRINNING;
        assertThat(DisplayNames.problem(claim)).isEqualTo(DisplayNames.TOO_LONG);
        assertThat(DisplayNames.fromClaim(claim)).isEqualTo(GRINNING.repeat(99));
    }

    @Test
    void truncationLeavingHalfAKeycapTrimsBack() {
        String claim = "a".repeat(99) + cps('1', 0xFE0F, 0x20E3);
        assertThat(DisplayNames.fromClaim(claim)).isEqualTo("a".repeat(99) + "1");
    }

    @Test
    void truncationEndingOnACompleteSequenceIsKept() {
        String sequence = cps(0x1F468, 0x200D, 0x1F469); // 3 code points
        assertThat(DisplayNames.fromClaim(GRINNING.repeat(97) + sequence + "tail"))
                .isEqualTo(GRINNING.repeat(97) + sequence);
    }

    @Test
    void aBadCharacterBeyondTheCutIsNotLookedAtButOneBeforeItSkipsTheClaim() {
        assertThat(DisplayNames.fromClaim("a".repeat(100) + "\u0000")).isEqualTo("a".repeat(100));
        assertThat(DisplayNames.fromClaim("a\u0000" + "a".repeat(120))).isNull();
    }

    @Test
    void rawClaimsOverTheHardBoundAreSkippedBeforeAnyProcessing() {
        assertThat(DisplayNames.fromClaim("a".repeat(DisplayNames.MAX_CLAIM_UNITS))).isEqualTo("a".repeat(100));
        assertThat(DisplayNames.fromClaim("a".repeat(DisplayNames.MAX_CLAIM_UNITS + 1))).isNull();
        assertThat(DisplayNames.fromClaim(" ".repeat(DisplayNames.MAX_CLAIM_UNITS + 1) + "Ana")).isNull();
    }
}
