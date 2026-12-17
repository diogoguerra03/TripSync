package com.tripsync.testsupport;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.MutablePropertySources;

/**
 * Makes it impossible for an application context of a test to reach a real provider, however the machine is set up.
 *
 * <p>It is registered for every {@code SpringApplication} of the test classpath
 * ({@code META-INF/spring.factories}) and adds a property source that wins over the process environment, system
 * properties, command-line arguments, {@code SPRING_APPLICATION_JSON}, the repo-root {@code .env} and
 * {@code application.yml}: every provider key is blank and every provider switch is off. A developer's
 * {@code TRIPSYNC_AI_ENABLED=true}, {@code GOOGLE_GEMINI_API_KEY}, {@code TRIPSYNC_AI_API_KEY},
 * {@code GEOAPIFY_API_KEY} or {@code TRIPSYNC_PLACES_API_KEY} therefore change nothing.
 *
 * <p>Only what a test sets itself, in {@code @SpringBootTest(properties = ...)} or a test property source, stays
 * above it, and test code that does so is checked by {@code NoRealCredentialsInTestsTest}. Tests that need a provider
 * build it directly with a dummy key and the address of an in-process server.
 */
public final class TestProviderGuard implements ApplicationContextInitializer<ConfigurableApplicationContext> {

    public static final String SOURCE_NAME = "tripsync-test-provider-guard";

    /** Where a test's own properties live: the guard goes right under them. */
    private static final String[] TEST_SOURCES = {"Inlined Test Properties", "Dynamic Test Properties"};

    /** Everything that would let the application call a real provider. */
    public static Map<String, Object> blocked() {
        Map<String, Object> blocked = new LinkedHashMap<>();
        blocked.put("tripsync.ai.enabled", "false");
        blocked.put("tripsync.ai.api-key", "");
        blocked.put("tripsync.places.api-key", "");
        blocked.put("tripsync.routing.api-key", "");
        blocked.put("tripsync.candidates.enabled", "false");
        blocked.put("tripsync.candidates.api-key", "");
        blocked.put("tripsync.unsplash.access-key", "");
        blocked.put("tripsync.email.enabled", "false");
        blocked.put("tripsync.email.api-key", "");
        return blocked;
    }

    @Override
    public void initialize(ConfigurableApplicationContext context) {
        apply(context.getEnvironment());
    }

    /** Public for the tests of the guard itself. */
    public static void apply(ConfigurableEnvironment environment) {
        MutablePropertySources sources = environment.getPropertySources();
        sources.remove(SOURCE_NAME);
        MapPropertySource guard = new MapPropertySource(SOURCE_NAME, blocked());
        String below = null;
        for (String test : TEST_SOURCES) {
            // The lowest of the test's own sources, so that all of them stay above the guard.
            if (sources.contains(test) && (below == null || sources.precedenceOf(sources.get(test)) > sources
                    .precedenceOf(sources.get(below)))) {
                below = test;
            }
        }
        if (below == null) {
            sources.addFirst(guard);
        } else {
            sources.addAfter(below, guard);
        }
    }
}
