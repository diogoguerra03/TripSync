package com.tripsync.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;

/** The behaviour itself is covered where it matters (GeoapifyPlaceProviderTest, a closed connection). */
class OutboundHttpTest {

    @Test
    void theApplicationAppliesItBeforeAnythingElseStarts() throws Exception {
        String main = Files.readString(Path.of("src/main/java/com/tripsync/TripSyncApplication.java"));

        assertThat(main).containsPattern(
                "(?m)^\\s*OutboundHttp\\.sendEachRequestOnce\\(\\);[^\\n]*\\R\\s*SpringApplication\\.run\\(");
    }

    @Test
    void itLimitsTheClientToOneAttempt() {
        String before = System.getProperty(OutboundHttp.ATTEMPTS_PROPERTY);
        // The build sets it for the whole test run, because the client reads it only once.
        assertThat(before).isEqualTo("1");

        try {
            System.clearProperty(OutboundHttp.ATTEMPTS_PROPERTY);

            OutboundHttp.sendEachRequestOnce();

            assertThat(System.getProperty(OutboundHttp.ATTEMPTS_PROPERTY)).isEqualTo("1");
        } finally {
            System.setProperty(OutboundHttp.ATTEMPTS_PROPERTY, before);
        }
    }
}
