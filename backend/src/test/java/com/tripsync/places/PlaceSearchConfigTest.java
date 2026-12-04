package com.tripsync.places;

import static com.tripsync.places.PlaceSearchTestSupport.FAKE_KEY;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@ExtendWith(OutputCaptureExtension.class)
class PlaceSearchConfigTest {

    private final ApplicationContextRunner runner =
            new ApplicationContextRunner().withUserConfiguration(PlaceSearchConfig.class);

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "your_geoapify_api_key_here_replace_me"})
    void withoutAKeyOrWithTheExamplePlaceholderTheApplicationStartsWithoutAProvider(String key) {
        runner.withPropertyValues("tripsync.places.api-key=" + key).run(context -> {
            assertThat(context).hasNotFailed();
            PlaceProvider provider = context.getBean(PlaceProvider.class);
            assertThat(provider).isInstanceOf(NotConfiguredPlaceProvider.class);
            assertThat(provider.available()).isFalse();
        });
    }

    @Test
    void withAKeyTheGeoapifyProviderIsUsedAndTheKeyIsNeverPrinted(CapturedOutput output) {
        runner.withPropertyValues("tripsync.places.api-key=" + FAKE_KEY).run(context -> {
            assertThat(context.getBean(PlaceProvider.class)).isInstanceOf(GeoapifyPlaceProvider.class);
            assertThat(context.getBean(PlaceSearchProperties.class).toString())
                    .contains("apiKey=***").doesNotContain(FAKE_KEY);
        });
        assertThat(output.getAll()).doesNotContain(FAKE_KEY);
    }

    @Test
    void theDefaultsAreTheApprovedLimits() {
        PlaceSearchProperties p = new PlaceSearchProperties(null, null, null, null, null, null, null, null, null);

        assertThat(p.connectTimeout()).isEqualTo(Duration.ofSeconds(2));
        assertThat(p.requestTimeout()).isEqualTo(Duration.ofSeconds(4));
        assertThat(p.maxResponseBytes()).isEqualTo(65_536);
        assertThat(p.perUserPerMinute()).isEqualTo(30);
        assertThat(p.perUserPerDay()).isEqualTo(200);
        assertThat(p.globalPerSecond()).isEqualTo(4);
        assertThat(p.globalConcurrent()).isEqualTo(4);
        assertThat(p.dailyBudget()).isEqualTo(1500);
        assertThat(p.toString()).contains("apiKey=<unset>");
    }

    @ParameterizedTest
    @ValueSource(strings = {"connect-timeout=50ms", "connect-timeout=11s", "request-timeout=50ms",
        "request-timeout=11s", "max-response-bytes=1023", "max-response-bytes=1048577", "per-user-per-minute=0",
        "per-user-per-minute=301", "per-user-per-day=0", "per-user-per-day=100001", "global-per-second=0",
        "global-per-second=101", "global-concurrent=0", "global-concurrent=101", "daily-budget=0",
        "daily-budget=100001"})
    void limitsOutOfRangeStopTheStartNamingTheSetting(String property) {
        runner.withPropertyValues("tripsync.places." + property).run(context -> assertThat(context)
                .getFailure().rootCause().hasMessageContaining("tripsync.places." + property.split("=")[0]));
    }

    /** The test override hides this line everywhere else: without it production search would silently be off. */
    @Test
    void theApplicationConfigurationTakesTheKeyFromTheEnvironmentVariable() throws Exception {
        var sources = new org.springframework.boot.env.YamlPropertySourceLoader()
                .load("application", new org.springframework.core.io.ClassPathResource("application.yml"));

        assertThat(String.valueOf(sources.get(0).getProperty("tripsync.places.api-key")))
                .isEqualTo("${GEOAPIFY_API_KEY:}");
    }

    @Test
    void theFailureNamesTheSettingNotTheKey() {
        assertThatThrownBy(() -> new PlaceSearchProperties(FAKE_KEY, null, null, null, 0, null, null, null, null)
                .validate()).hasMessageContaining("per-user-per-minute").hasMessageNotContaining(FAKE_KEY);
    }
}
