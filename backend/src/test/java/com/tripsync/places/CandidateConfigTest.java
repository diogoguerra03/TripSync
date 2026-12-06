package com.tripsync.places;

import static com.tripsync.places.CandidateTestSupport.FAKE_KEY;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;

/** The settings of candidate retrieval, the credit arithmetic and how the provider is wired. */
@ExtendWith(OutputCaptureExtension.class)
class CandidateConfigTest {

    /** Without the machine's environment: a developer's switch or key must not change these tests. */
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withInitializer(context -> context.getEnvironment().getPropertySources()
                    .remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME))
            .withUserConfiguration(CandidateProviderConfig.class);

    private static CandidateProperties defaults() {
        return new CandidateProperties(null, null, null, null, null, null, null, null, null, null, null, null, null,
                null, null);
    }

    @Test
    void theDefaultsAreTheApprovedOnes() {
        CandidateProperties p = defaults();
        p.validate();

        assertThat(p.enabled()).isFalse();
        assertThat(p.radiusMeters()).isEqualTo(8000);
        assertThat(p.dailyBudget()).isEqualTo(300);
        assertThat(p.perUserCreditsPerDay()).isEqualTo(30);
        assertThat(p.maxCandidates()).isEqualTo(60);
        assertThat(p.maxResponseBytes()).isEqualTo(256 * 1024);
        assertThat(p.requestTimeout()).isEqualTo(Duration.ofSeconds(5));
        assertThat(p.generationDeadline()).isEqualTo(Duration.ofSeconds(20));
        assertThat(p.destinationCacheTtl()).isEqualTo(Duration.ofHours(24));
        assertThat(p.toString()).contains("apiKey=<unset>");
    }

    @ParameterizedTest
    @CsvSource({"1,40,2,3", "2,40,2,5", "3,20,1,4", "4,20,1,5", "5,20,1,6"})
    void theLimitPerInterestAndTheWorstCaseOfAGeneration(int interests, int limit, int perRequest, int worst) {
        CandidateProperties p = defaults();

        assertThat(p.perInterestLimit(interests)).isEqualTo(limit);
        assertThat(CandidateProperties.creditsFor(limit)).isEqualTo(perRequest);
        assertThat(p.worstCaseCredits(interests, false)).isEqualTo(worst);
        assertThat(p.worstCaseCredits(interests, true)).isEqualTo(worst - 1);
        assertThat(p.largestWorstCase()).isEqualTo(6);
    }

    @ParameterizedTest
    @CsvSource({"1,1", "19,1", "20,1", "21,2", "40,2", "41,3", "115,6", "500,25"})
    void aPlacesRequestCostsOneCreditForEveryTwentyPlacesAndAtLeastOne(int places, int credits) {
        assertThat(CandidateProperties.creditsFor(places)).isEqualTo(credits);
        assertThat(CandidateProperties.creditsFor(0)).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "connect-timeout=50ms", "connect-timeout=11s", "request-timeout=50ms", "request-timeout=11s",
        "generation-deadline=999ms", "generation-deadline=61s", "destination-cache-ttl=500ms",
        "destination-cache-ttl=25h", "max-response-bytes=1023", "max-response-bytes=1048577", "radius-meters=499",
        "radius-meters=50001", "max-per-interest=19", "max-per-interest=101", "places-budget=19",
        "places-budget=201", "max-candidates=9", "max-candidates=201", "daily-budget=0",
        "per-user-credits-per-day=0", "per-user-credits-per-day=5", "per-user-credits-per-day=301",
        "concurrent-generations=0", "concurrent-generations=21", "destination-cache-entries=0",
        "destination-cache-entries=10001"})
    void settingsOutOfRangeStopTheStartNamingTheSettingEvenWhenOff(String property) {
        runner.withPropertyValues("tripsync.candidates." + property).run(context -> assertThat(context)
                .getFailure().rootCause().hasMessageContaining("tripsync.candidates." + property.split("=")[0]));
    }

    @Test
    void aRequestTimeoutLongerThanTheGenerationDeadlineIsRefused() {
        runner.withPropertyValues("tripsync.candidates.request-timeout=5s", "tripsync.candidates.generation-deadline=4s")
                .run(context -> assertThat(context).getFailure().rootCause().hasMessageContaining("request-timeout"));
    }

    @Test
    void theLargestGenerationMustBeAbleToRun() {
        assertThatThrownBy(() -> new CandidateProperties(null, null, null, null, null, null, null, null, null, null,
                5, 5, null, null, null).validate()).hasMessageContaining("at least 6");
    }

    @Test
    void itIsOffByDefaultEvenWithAKey() {
        runner.withPropertyValues("tripsync.candidates.api-key=" + FAKE_KEY).run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(CandidateProvider.class)).isInstanceOf(NotConfiguredCandidateProvider.class);
        });
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "your_key_here_replace_me"})
    void switchedOnWithoutAKeyItStaysUnavailable(String key, CapturedOutput output) {
        runner.withPropertyValues("tripsync.candidates.enabled=true", "tripsync.candidates.api-key=" + key)
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context.getBean(CandidateProvider.class))
                            .isInstanceOf(NotConfiguredCandidateProvider.class);
                });
        assertThat(output.getAll()).contains("GEOAPIFY_API_KEY is not set");
    }

    @Test
    void switchedOnWithAKeyItUsesGeoapifyAndNeverPrintsTheKey(CapturedOutput output) {
        runner.withPropertyValues("tripsync.candidates.enabled=true", "tripsync.candidates.api-key=" + FAKE_KEY)
                .run(context -> {
                    assertThat(context.getBean(CandidateProvider.class)).isInstanceOf(GeoapifyCandidateProvider.class);
                    assertThat(context.getBean(CandidateProvider.class).available()).isTrue();
                    assertThat(context.getBean(CandidateProperties.class).toString())
                            .contains("apiKey=***").doesNotContain(FAKE_KEY);
                });
        assertThat(output.getAll()).contains("Candidate retrieval is enabled").doesNotContain(FAKE_KEY);
    }

    /** The test override of src/test/resources/config hides these lines everywhere else. */
    @Test
    void theApplicationConfigurationTakesTheSwitchFromTheEnvironmentAndTheKeyFromPlaceSearch() throws Exception {
        var source = new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yml")).get(0);

        assertThat(String.valueOf(source.getProperty("tripsync.candidates.enabled")))
                .isEqualTo("${TRIPSYNC_CANDIDATES_ENABLED:false}");
        assertThat(String.valueOf(source.getProperty("tripsync.candidates.api-key")))
                .isEqualTo("${tripsync.places.api-key:}");
    }

    /** What application.yml says is what the code would default to. */
    @Test
    void theApplicationConfigurationPassesValidationAsWritten() throws Exception {
        var yaml = new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yml")).get(0);

        runner.withInitializer(context -> context.getEnvironment().getPropertySources().addLast(yaml))
                .withPropertyValues("tripsync.candidates.enabled=false", "tripsync.candidates.api-key=").run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context.getBean(CandidateProperties.class)).isEqualTo(defaults());
                });
    }
}
