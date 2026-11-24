package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

/**
 * JDBC bind-parameter logging (Spring's StatementCreatorUtils, Hibernate's org.hibernate.orm.jdbc.bind) prints
 * bound values, invitee emails included, at TRACE. No shipped configuration may turn that on: this reads the
 * application*.yml resources and fails on any TRACE level or any JDBC/bind/SQL logger configuration.
 */
class ApplicationLoggingConfigTest {

    private static final List<String> FILES = List.of("application.yml", "application-dev.yml", "application-prod.yml");
    private static final Pattern RISKY_LOGGER = Pattern.compile(
            "org\\.springframework\\.jdbc|org\\.hibernate\\.orm\\.jdbc|org\\.hibernate\\.SQL|org\\.hibernate\\.type"
                    + "|org\\.hibernate\\.orm\\.sql|StatementCreatorUtils|org\\.postgresql",
            Pattern.CASE_INSENSITIVE);

    private static String read(String name) throws IOException {
        try (InputStream in = new ClassPathResource(name).getInputStream()) {
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    void noShippedProfileEnablesTraceLevelLogging() throws IOException {
        for (String file : FILES) {
            assertThat(read(file)).as(file).doesNotContainIgnoringCase("TRACE");
        }
    }

    @Test
    void noShippedProfileConfiguresJdbcBindOrSqlLoggers() throws IOException {
        for (String file : FILES) {
            assertThat(RISKY_LOGGER.matcher(read(file)).find()).as(file).isFalse();
        }
    }

    @Test
    void sqlEchoingIsOffInEveryProfile() throws IOException {
        for (String file : FILES) {
            assertThat(read(file)).as(file).doesNotContainPattern("(?i)show-sql:\\s*true")
                    .doesNotContainPattern("(?i)format_sql:\\s*true");
        }
    }
}
