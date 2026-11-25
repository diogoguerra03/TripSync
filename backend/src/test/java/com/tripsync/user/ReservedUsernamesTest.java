package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.StringReader;
import java.util.Set;
import org.junit.jupiter.api.Test;

class ReservedUsernamesTest {

    private static final Set<String> EXPECTED = Set.of("admin", "administrator", "support", "tripsync", "system", "staff",
            "official", "security", "root", "help", "moderator", "mod", "abuse", "postmaster", "noreply", "api", "www");

    private static ReservedUsernames parse(String text) {
        return ReservedUsernames.parse(new StringReader(text), "test.txt");
    }

    @Test
    void realResourceHasExactlyTheSeventeenNames() {
        ReservedUsernames reserved = ReservedUsernames.fromResource(ReservedUsernames.DEFAULT_RESOURCE);
        assertThat(reserved.names()).hasSize(17).isEqualTo(EXPECTED);
        assertThatThrownBy(() -> reserved.names().add("x")).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void everyReservedEntryIsAValidCanonicalUsernameAndIsReserved() {
        ReservedUsernames reserved = ReservedUsernames.fromResource(ReservedUsernames.DEFAULT_RESOURCE);
        for (String name : reserved.names()) {
            assertThat(Usernames.isCanonical(name)).as(name).isTrue();
            assertThat(reserved.isReserved(name)).as(name).isTrue();
        }
    }

    @Test
    void matchingIsExactOnTheCanonicalForm() {
        ReservedUsernames reserved = ReservedUsernames.fromResource(ReservedUsernames.DEFAULT_RESOURCE);
        assertThat(reserved.isReserved("admin")).isTrue();
        assertThat(reserved.isReserved("administrator")).isTrue();
        assertThat(reserved.isReserved("mod")).isTrue();
        assertThat(reserved.isReserved("admin1")).isFalse();
        assertThat(reserved.isReserved("adm")).isFalse();
        assertThat(reserved.isReserved("the.admin")).isFalse();
        assertThat(reserved.isReserved("admin.")).isFalse();
        assertThat(reserved.isReserved("Admin")).isFalse(); // no normalisation at this layer
        assertThat(reserved.isReserved(" admin")).isFalse();
        assertThat(reserved.isReserved("")).isFalse();
        assertThat(reserved.isReserved(null)).isFalse();
    }

    @Test
    void commentsBlankLinesAndWhitespaceAreTolerated() {
        ReservedUsernames r = parse("# header\n\n   \n  admin  \n\t# indented comment\nsupport\n\n");
        assertThat(r.names()).containsExactlyInAnyOrder("admin", "support");
    }

    @Test
    void crlfAndLoneCrLineEndingsAreTolerated() {
        assertThat(parse("# c\r\nadmin\r\nsupport\r\n").names()).containsExactlyInAnyOrder("admin", "support");
        assertThat(parse("admin\rsupport").names()).containsExactlyInAnyOrder("admin", "support");
        assertThat(parse("admin\nsupport").names()).containsExactlyInAnyOrder("admin", "support"); // no trailing newline
    }

    @Test
    void duplicatesFailWithLineNumbers() {
        assertThatThrownBy(() -> parse("admin\n# x\nroot\nadmin\n"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("Reserved usernames resource 'test.txt' line 4: DUPLICATE_OF_LINE_1");
    }

    @Test
    void invalidEntriesFailWithResourceLineAndReasonButNeverTheContent() {
        String[][] cases = {
            {"Admin", "ILLEGAL_CHARACTERS"}, {"ad min", "ILLEGAL_CHARACTERS"}, {"jóse", "ILLEGAL_CHARACTERS"},
            {"﻿admin", "ILLEGAL_CHARACTERS"}, {"ab", "TOO_SHORT"}, {"a".repeat(31), "TOO_LONG"},
            {".admin", "LEADING_OR_TRAILING_SEPARATOR"}, {"a..b", "CONSECUTIVE_SEPARATORS"}, {"1234", "NO_LETTER"},
            {"admin # trailing comment", "ILLEGAL_CHARACTERS"}};
        for (String[] c : cases) {
            assertThatThrownBy(() -> parse("# header\nroot\n" + c[0] + "\n"))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("Reserved usernames resource 'test.txt' line 3: INVALID_ENTRY:" + c[1])
                    .message().doesNotContain(c[0].strip().isEmpty() ? "\u0000" : c[0].strip().substring(0, 2));
        }
    }

    @Test
    void emptyResourceFails() {
        for (String text : new String[] {"", "\n\n", "# only comments\n", "   \r\n"}) {
            assertThatThrownBy(() -> parse(text))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessage("Reserved usernames resource 'test.txt' has no entries (EMPTY_RESOURCE)");
        }
    }

    @Test
    void missingResourceFailsNamingTheResource() {
        assertThatThrownBy(() -> ReservedUsernames.fromResource("does-not-exist.txt"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("Reserved usernames resource 'does-not-exist.txt' not found (MISSING_RESOURCE)");
    }
}
