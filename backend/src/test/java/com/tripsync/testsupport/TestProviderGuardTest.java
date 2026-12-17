package com.tripsync.testsupport;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.ai.AiConfig;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.SpringFactoriesLoader;

/**
 * Regression tests for an accidental activation of a real provider in a test: whatever the environment, system
 * properties or {@code application.yml} say, an application context of the tests has no provider key and no switch.
 * All values here are dummies.
 */
class TestProviderGuardTest {

    private static final String DUMMY = "dummy-guard-test-value-0000";

    /** A machine where somebody has exported the real names of everything: a stand-in for a developer's shell. */
    private static final Map<String, Object> HOSTILE_ENVIRONMENT = Map.ofEntries(
            Map.entry("TRIPSYNC_AI_ENABLED", "true"),
            Map.entry("TRIPSYNC_AI_API_KEY", DUMMY),
            Map.entry("GOOGLE_GEMINI_API_KEY", DUMMY),
            Map.entry("GEOAPIFY_API_KEY", DUMMY),
            Map.entry("TRIPSYNC_PLACES_API_KEY", DUMMY),
            Map.entry("TRIPSYNC_ROUTING_API_KEY", DUMMY),
            Map.entry("TRIPSYNC_CANDIDATES_ENABLED", "true"),
            Map.entry("TRIPSYNC_CANDIDATES_API_KEY", DUMMY),
            Map.entry("TRIPSYNC_UNSPLASH_ACCESS_KEY", DUMMY),
            Map.entry("TRIPSYNC_EMAIL_ENABLED", "true"),
            Map.entry("BREVO_API_KEY", DUMMY));

    private static ApplicationContextRunner runner(boolean guarded) {
        ApplicationContextRunner runner = new ApplicationContextRunner()
                .withInitializer(context -> {
                    var sources = context.getEnvironment().getPropertySources();
                    sources.remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
                    sources.addLast(new SystemEnvironmentPropertySource(
                            StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME, HOSTILE_ENVIRONMENT));
                    try {
                        // application.yml as written: it takes the key and the switch from the environment.
                        sources.addLast(new YamlPropertySourceLoader()
                                .load("application", new ClassPathResource("application.yml")).get(0));
                    } catch (java.io.IOException e) {
                        throw new java.io.UncheckedIOException(e);
                    }
                })
                .withUserConfiguration(AiConfig.class);
        return guarded ? runner.withInitializer(new TestProviderGuard()) : runner;
    }

    /** Proves the premise: without the guard, such an environment WOULD switch the provider on. */
    @Test
    void withoutTheGuardAHostileEnvironmentWouldEnableTheProvider() {
        runner(false).run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(com.tripsync.ai.AiService.class).available()).isTrue();
        });
    }

    @Test
    void withTheGuardNoEnvironmentVariableEnablesTheAiProvider() {
        runner(true).run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(com.tripsync.ai.AiService.class).available()).isFalse();
            assertThat(context.getBean("aiProvider").getClass().getSimpleName())
                    .isEqualTo("NotConfiguredAiProvider");
        });
    }

    @Test
    void theGuardBlocksEveryKeyAndSwitchFromEveryHostileSource() {
        runner(true).run(context -> {
            var environment = context.getEnvironment();
            for (String name : TestProviderGuard.blocked().keySet()) {
                String value = environment.getProperty(name);
                // Booleans, so that a failure never prints what it found.
                assertThat(value == null || value.isEmpty() || value.equals("false"))
                        .as(name + " is blocked").isTrue();
            }
        });
    }

    @Test
    void commandLineAndSystemPropertiesAreBlockedToo() {
        var environment = new StandardEnvironment();
        environment.getPropertySources().addFirst(new MapPropertySource("commandLineArgs",
                Map.of("tripsync.ai.enabled", "true", "tripsync.ai.api-key", DUMMY)));
        environment.getPropertySources().addFirst(new MapPropertySource("Inlined Test Properties",
                Map.of("tripsync.some-test.setting", "kept")));

        TestProviderGuard.apply(environment);

        assertThat(environment.getProperty("tripsync.ai.enabled")).isEqualTo("false");
        assertThat(environment.getProperty("tripsync.ai.api-key")).isEmpty();
        assertThat(environment.getProperty("tripsync.some-test.setting")).isEqualTo("kept");
        // Applying twice leaves one source, in the same place.
        TestProviderGuard.apply(environment);
        assertThat(environment.getPropertySources().stream().filter(s -> s.getName()
                .equals(TestProviderGuard.SOURCE_NAME))).hasSize(1);
    }

    @Test
    void aTestsOwnInlinedPropertiesStayAboveTheGuard() {
        var environment = new StandardEnvironment();
        environment.getPropertySources().addFirst(new MapPropertySource("Inlined Test Properties",
                Map.of("tripsync.ai.api-key", "test-dummy-ai-key-000")));

        TestProviderGuard.apply(environment);

        assertThat(environment.getProperty("tripsync.ai.api-key")).isEqualTo("test-dummy-ai-key-000");
    }

    /** The guard only works if every SpringApplication of the tests loads it. */
    @Test
    void theGuardIsRegisteredForEverySpringApplicationOfTheTests() {
        @SuppressWarnings("rawtypes")
        List<ApplicationContextInitializer> found = SpringFactoriesLoader.forDefaultResourceLocation(
                getClass().getClassLoader()).load(ApplicationContextInitializer.class);

        assertThat(found).anyMatch(initializer -> initializer instanceof TestProviderGuard);
    }

    /** Defence in depth: the test JVM itself has been started without the keys (maven-surefire-plugin). */
    @Test
    void theTestJvmHasNoProviderKeyInItsEnvironment() {
        for (String name : List.of("GOOGLE_GEMINI_API_KEY", "GEOAPIFY_API_KEY", "UNSPLASH_ACCESS_KEY",
                "TRIPSYNC_AI_API_KEY", "TRIPSYNC_PLACES_API_KEY", "TRIPSYNC_ROUTING_API_KEY",
                "TRIPSYNC_CANDIDATES_API_KEY", "TRIPSYNC_UNSPLASH_ACCESS_KEY", "BREVO_API_KEY")) {
            String value = System.getenv(name);
            assertThat(value == null || value.isBlank()).as(name + " is not exported to tests").isTrue();
        }
        for (String name : List.of("TRIPSYNC_AI_ENABLED", "TRIPSYNC_CANDIDATES_ENABLED", "TRIPSYNC_EMAIL_ENABLED")) {
            String value = System.getenv(name);
            assertThat(value == null || value.isBlank() || value.equals("false")).as(name + " is off").isTrue();
        }
    }
}
