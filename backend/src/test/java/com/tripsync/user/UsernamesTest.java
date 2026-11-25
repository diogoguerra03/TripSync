package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.tripsync.user.Usernames.Violation;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

class UsernamesTest {

    /** The database rule, expressed in Java: ^[a-z0-9]+([._][a-z0-9]+)*$ AND [a-z] AND length 3..30. */
    private static final Pattern DB_FORMAT = Pattern.compile("[a-z0-9]+([._][a-z0-9]+)*");
    private static final Pattern DB_LETTER = Pattern.compile(".*[a-z].*", Pattern.DOTALL);

    static List<UsernameCorpus.Sample> corpus() {
        return UsernameCorpus.ALL;
    }

    @ParameterizedTest
    @MethodSource("corpus")
    void checkReportsTheExpectedFirstViolation(UsernameCorpus.Sample sample) {
        assertThat(Usernames.check(sample.value())).as(sample.toString()).isEqualTo(Optional.ofNullable(sample.violation()));
        assertThat(Usernames.isCanonical(sample.value())).isEqualTo(sample.valid());
    }

    @ParameterizedTest
    @MethodSource("corpus")
    void javaRulesAgreeWithTheDatabaseRuleExpressedAsARegex(UsernameCorpus.Sample sample) {
        String v = sample.value();
        boolean db = v.length() >= 3 && v.length() <= 30 && DB_FORMAT.matcher(v).matches() && DB_LETTER.matcher(v).matches();
        assertThat(Usernames.isCanonical(v)).as(sample.toString()).isEqualTo(db);
    }

    @Test
    void corpusCoversEveryViolationAndTheThirtyCharBoundary() {
        assertThat(UsernameCorpus.ALL.stream().map(UsernameCorpus.Sample::violation).distinct())
                .containsExactlyInAnyOrder(null, Violation.TOO_SHORT, Violation.TOO_LONG, Violation.ILLEGAL_CHARACTERS,
                        Violation.NO_LETTER, Violation.LEADING_OR_TRAILING_SEPARATOR, Violation.CONSECUTIVE_SEPARATORS);
        assertThat(UsernameCorpus.THIRTY).hasSize(30);
        assertThat(Usernames.isCanonical("ab")).isFalse();
        assertThat(Usernames.isCanonical("abc")).isTrue();
        assertThat(Usernames.isCanonical("a".repeat(30))).isTrue();
        assertThat(Usernames.isCanonical("a".repeat(31))).isFalse();
    }

    @Test
    void nullAndNulAreDefinedViolationsNotExceptions() {
        assertThat(Usernames.check(null)).contains(Violation.MISSING);
        assertThat(Usernames.isCanonical(null)).isFalse();
        assertThat(Usernames.check("ab\u0000c")).contains(Violation.ILLEGAL_CHARACTERS);
        assertThat(Usernames.check("ab\uD83Dc")).contains(Violation.ILLEGAL_CHARACTERS); // unpaired surrogate
    }

    @ParameterizedTest
    @ValueSource(strings = {"AB", "A", "é", "éé", "!"})
    void illegalCharactersWinOverLength(String value) {
        assertThat(Usernames.check(value)).contains(Violation.ILLEGAL_CHARACTERS);
    }

    @Test
    void precedenceIsDeterministic() {
        assertThat(Usernames.check("..")).contains(Violation.TOO_SHORT); // before separators
        assertThat(Usernames.check("12")).contains(Violation.TOO_SHORT); // before NO_LETTER
        assertThat(Usernames.check("1".repeat(31))).contains(Violation.TOO_LONG); // before NO_LETTER
        assertThat(Usernames.check("." + "a".repeat(31))).contains(Violation.TOO_LONG); // before separators
        assertThat(Usernames.check("._1")).contains(Violation.LEADING_OR_TRAILING_SEPARATOR); // before consecutive
        assertThat(Usernames.check("1_")).contains(Violation.TOO_SHORT);
        assertThat(Usernames.check("1..1")).contains(Violation.CONSECUTIVE_SEPARATORS); // before NO_LETTER
        assertThat(Usernames.check("_1_")).contains(Violation.LEADING_OR_TRAILING_SEPARATOR); // before NO_LETTER
        assertThat(Usernames.check("1.1")).contains(Violation.NO_LETTER);
    }

    // ---- strict

    @Test
    void parseCanonicalAcceptsCanonicalAndNeverConverts() {
        assertThat(Usernames.parseCanonical("diogo.guerra").value()).isEqualTo("diogo.guerra");
        for (String input : new String[] {"Bob", " bob", "bob ", "bob\n", "@bob", "BOB", "Kelvin"}) {
            assertThatThrownBy(() -> Usernames.parseCanonical(input)).isInstanceOf(InvalidUsernameException.class);
        }
        assertThatThrownBy(() -> Usernames.parseCanonical(null))
                .isInstanceOfSatisfying(InvalidUsernameException.class, e -> assertThat(e.violation()).isEqualTo(Violation.MISSING));
        assertThatThrownBy(() -> Usernames.parseCanonical("Bob"))
                .isInstanceOfSatisfying(InvalidUsernameException.class,
                        e -> assertThat(e.violation()).isEqualTo(Violation.ILLEGAL_CHARACTERS));
    }

    // ---- lenient

    @Test
    void normalizeTrimsAsciiWhitespaceAndFoldsOnlyAsciiLetters() {
        assertThat(Usernames.normalize("Bob")).isEqualTo("bob");
        assertThat(Usernames.normalize("  DIOGO_Guerra\t\n")).isEqualTo("diogo_guerra");
        assertThat(Usernames.normalize("\u000B\f\r ABC.1 \u000B")).isEqualTo("abc.1");
        assertThat(Usernames.normalize("")).isEmpty();
        assertThat(Usernames.normalize("  ")).isEmpty();
        assertThat(Usernames.normalize("a b")).isEqualTo("a b"); // inner whitespace is kept (and later rejected)
        assertThat(Usernames.normalize("@Bob")).isEqualTo("@bob"); // no at-sign handling here
        assertThat(Usernames.normalize("A-Z[]`@")).isEqualTo("a-z[]`@"); // only A-Z fold
        StringBuilder all = new StringBuilder();
        for (char c = 'A'; c <= 'Z'; c++) {
            all.append(c);
        }
        assertThat(Usernames.normalize(all.toString())).isEqualTo("abcdefghijklmnopqrstuvwxyz");
    }

    @ParameterizedTest
    @ValueSource(strings = {"Kelvin", "keKvin", "İstanbul", "İ", "ıstanbul", "ＡＢＣ",
        "José", "bob ", " bob", "　bob", "bob​", "﻿bob", "😀"})
    void normalizeNeverFoldsNonAsciiIntoAsciiAndRejectsIt(String input) {
        assertThatThrownBy(() -> Usernames.normalize(input))
                .isInstanceOfSatisfying(InvalidUsernameException.class,
                        e -> assertThat(e.violation()).isEqualTo(Violation.ILLEGAL_CHARACTERS));
        assertThatThrownBy(() -> Usernames.parseLenient(input)).isInstanceOf(InvalidUsernameException.class);
    }

    @Test
    void normalizeNullIsMissing() {
        assertThatThrownBy(() -> Usernames.normalize(null))
                .isInstanceOfSatisfying(InvalidUsernameException.class, e -> assertThat(e.violation()).isEqualTo(Violation.MISSING));
    }

    @Test
    void parseLenientNormalizesThenValidates() {
        assertThat(Usernames.parseLenient("  Bob_Smith\n").value()).isEqualTo("bob_smith");
        assertThatThrownBy(() -> Usernames.parseLenient("  12  "))
                .isInstanceOfSatisfying(InvalidUsernameException.class, e -> assertThat(e.violation()).isEqualTo(Violation.TOO_SHORT));
        assertThatThrownBy(() -> Usernames.parseLenient("  B  b "))
                .isInstanceOfSatisfying(InvalidUsernameException.class,
                        e -> assertThat(e.violation()).isEqualTo(Violation.ILLEGAL_CHARACTERS));
        assertThatThrownBy(() -> Usernames.parseLenient("A__B"))
                .isInstanceOfSatisfying(InvalidUsernameException.class,
                        e -> assertThat(e.violation()).isEqualTo(Violation.CONSECUTIVE_SEPARATORS));
    }

    @Test
    void normalizedCorpusIsConsistentWithStrictRules() {
        for (UsernameCorpus.Sample s : UsernameCorpus.ALL) {
            if (s.valid()) {
                assertThat(Usernames.parseLenient(s.value()).value()).isEqualTo(s.value());
            }
        }
    }

    // ---- Username value type and messages

    @Test
    void usernameIsOnlyBuildableThroughValidationAndNeverPrintsItsValue() {
        Username u = new Username("secret.name");
        assertThat(u.value()).isEqualTo("secret.name");
        assertThat(u.toString()).isEqualTo("Username[redacted]").doesNotContain("secret");
        assertThat(("" + u + String.valueOf(List.of(u)))).doesNotContain("secret");
        assertThat(u).isEqualTo(new Username("secret.name")).hasSameHashCodeAs(new Username("secret.name"));
        assertThatThrownBy(() -> new Username("Not Valid")).isInstanceOf(InvalidUsernameException.class);
        assertThatThrownBy(() -> new Username(null)).isInstanceOf(InvalidUsernameException.class);
    }

    @Test
    void usernameIsNotAnIdentityType() {
        assertThat(Username.class.getInterfaces()).isEmpty();
        assertThat(Username.class.isRecord()).isTrue();
    }

    @Test
    void exceptionMessagesNeverEchoTheInput() {
        String secret = "Sup3r.S3cr3t NameK";
        for (Runnable action : List.<Runnable>of(
                () -> Usernames.parseCanonical(secret),
                () -> Usernames.parseLenient(secret),
                () -> Usernames.normalize(secret),
                () -> new Username(secret),
                () -> Usernames.parseCanonical("Sup3r.S3cr3t Name"))) {
            assertThatThrownBy(action::run)
                    .isInstanceOf(InvalidUsernameException.class)
                    .message().startsWith("Invalid username: ").doesNotContain("Sup3r", "S3cr3t", "K");
        }
        assertThat(new InvalidUsernameException(Violation.TOO_SHORT).getMessage()).isEqualTo("Invalid username: TOO_SHORT");
    }

    @Test
    void longHostileInputIsLinear() {
        String hostile = "a.".repeat(500_000) + "!";
        long start = System.nanoTime();
        assertThat(Usernames.check(hostile)).contains(Violation.ILLEGAL_CHARACTERS);
        assertThat(Usernames.check("a_".repeat(500_000))).contains(Violation.TOO_LONG);
        assertThat((System.nanoTime() - start) / 1_000_000).isLessThan(2_000);
    }
}
