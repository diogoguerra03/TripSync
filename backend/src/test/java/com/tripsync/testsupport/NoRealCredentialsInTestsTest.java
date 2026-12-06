package com.tripsync.testsupport;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * Scans the sources of the tests: no credential of a real provider may be written in them, and no test may read one
 * from the environment. Findings are reported by file and line, never by the text found.
 */
class NoRealCredentialsInTestsTest {

    private static final Path TESTS = Path.of("src", "test");

    /** The live validation harnesses read the environment on purpose; nothing else may. */
    private static final String HARNESS_SUFFIX = "LiveValidation.java";

    // Written in pieces so that this file does not match itself.
    private static final Pattern GOOGLE_KEY = Pattern.compile("AI" + "za[0-9A-Za-z_\\-]{20,}");
    private static final Pattern GEOAPIFY_KEY = Pattern.compile("(?i)(api[-_]?key|apikey)\\s*[=:]\\s*\"?[0-9a-f]{32}\\b");
    private static final Pattern SECRET_TOKEN = Pattern.compile("sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}");
    private static final Pattern READS_PROVIDER_ENVIRONMENT = Pattern.compile(
            "getenv\\([^)]*(GEMINI|GEOAPIFY|UNSPLASH|API_KEY|AI_ENABLED|CANDIDATES_ENABLED)");
    private static final Pattern READS_ENV_FILE = Pattern.compile("[\"'/\\\\]\\.env[\"'\\s)]");

    private static List<Path> sources() throws IOException {
        try (Stream<Path> files = Files.walk(TESTS)) {
            return files.filter(Files::isRegularFile)
                    .filter(p -> !p.getFileName().toString().equals(HARNESS_SUFFIX) && !p.getFileName().toString().endsWith(HARNESS_SUFFIX))
                    .filter(p -> p.toString().matches(".*\\.(java|properties|json|yml|yaml|txt|factories)$"))
                    .toList();
        }
    }

    private static List<String> findings(Pattern pattern, boolean allowThisFile) throws IOException {
        List<String> found = new ArrayList<>();
        for (Path file : sources()) {
            if (allowThisFile && file.getFileName().toString().startsWith("NoRealCredentialsInTestsTest")) {
                continue;
            }
            List<String> lines = Files.readAllLines(file, StandardCharsets.UTF_8);
            for (int i = 0; i < lines.size(); i++) {
                if (pattern.matcher(lines.get(i)).find()) {
                    found.add(file + ":" + (i + 1));
                }
            }
        }
        return found;
    }

    @Test
    void noGoogleKeyIsWrittenInATest() throws IOException {
        assertThat(findings(GOOGLE_KEY, true)).isEmpty();
    }

    @Test
    void noGeoapifyLookingKeyIsWrittenInATest() throws IOException {
        assertThat(findings(GEOAPIFY_KEY, true)).isEmpty();
    }

    @Test
    void noOtherSecretTokenIsWrittenInATest() throws IOException {
        assertThat(findings(SECRET_TOKEN, true)).isEmpty();
    }

    @Test
    void noTestReadsAProviderKeyOrSwitchFromTheEnvironment() throws IOException {
        assertThat(findings(READS_PROVIDER_ENVIRONMENT, true)).isEmpty();
    }

    @Test
    void noTestOpensTheRepoRootEnvFile() throws IOException {
        assertThat(findings(READS_ENV_FILE, true)).isEmpty();
    }

    @Test
    void theScannerFindsWhatItLooksFor() {
        assertThat(GOOGLE_KEY.matcher("key=" + "AI" + "za" + "x".repeat(35)).find()).isTrue();
        assertThat(GEOAPIFY_KEY.matcher("apiKey=" + "0123456789abcdef".repeat(2)).find()).isTrue();
        assertThat(READS_PROVIDER_ENVIRONMENT.matcher("System.getenv(\"GOOGLE_GEMINI_API_KEY\")").find()).isTrue();
        assertThat(READS_PROVIDER_ENVIRONMENT.matcher("System.getenv(\"TRIPSYNC_TEST_DB_URL\")").find()).isFalse();
        assertThat(GOOGLE_KEY.matcher("test-dummy-ai-key-000").find()).isFalse();
    }
}
