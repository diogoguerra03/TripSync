package com.tripsync.cover;

import static com.tripsync.cover.CoverTestSupport.FAKE_KEY;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.Properties;
import java.util.UUID;
import java.util.function.IntConsumer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.io.ClassPathResource;
import org.springframework.core.io.support.PropertiesLoaderUtils;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(OutputCaptureExtension.class)
class CoverConfigTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(CoverConfig.class);

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "your_key_here_replace_me"})
    void withoutAKeyTheApplicationStartsWithoutAProvider(String key) {
        runner.withPropertyValues("tripsync.unsplash.access-key=" + key).run(context -> {
            assertThat(context).hasNotFailed();
            CoverProvider provider = context.getBean(CoverProvider.class);
            assertThat(provider).isInstanceOf(NotConfiguredCoverProvider.class);
            assertThat(provider.available()).isFalse();
        });
    }

    @Test
    void withAKeyUnsplashIsUsedAndTheKeyIsNeverPrinted(CapturedOutput output) {
        runner.withPropertyValues("tripsync.unsplash.access-key=" + FAKE_KEY).run(context -> {
            assertThat(context.getBean(CoverProvider.class)).isInstanceOf(UnsplashCoverProvider.class);
            assertThat(context.getBean(UnsplashProperties.class).toString())
                    .contains("accessKey=***").doesNotContain(FAKE_KEY);
        });
        assertThat(output.getAll()).doesNotContain(FAKE_KEY);
    }

    /** The provider that is wired must report what remains to the limiter that is wired. No request is made. */
    @Test
    void whatTheProviderSaysRemainsReachesTheLimiter() {
        runner.withPropertyValues("tripsync.unsplash.access-key=" + FAKE_KEY).run(context -> {
            IntConsumer remaining = (IntConsumer) ReflectionTestUtils.getField(
                    context.getBean(CoverProvider.class), "remaining");
            CoverThrottle throttle = context.getBean(CoverThrottle.class);
            throttle.reserveSearch(UUID.randomUUID()).close();

            remaining.accept(0);

            assertThatThrownBy(() -> throttle.reserveSearch(UUID.randomUUID())).isInstanceOf(CoverException.class);
        });
    }

    @Test
    void theDefaultsAreTheApprovedLimits() {
        UnsplashProperties p = new UnsplashProperties(null, null, null, null, null, null, null, null, null);

        assertThat(p.connectTimeout()).isEqualTo(Duration.ofSeconds(2));
        assertThat(p.requestTimeout()).isEqualTo(Duration.ofSeconds(4));
        assertThat(p.maxResponseBytes()).isEqualTo(524_288);
        assertThat(p.globalPerHour()).isEqualTo(45);
        assertThat(p.searchCeiling()).isEqualTo(41);
        assertThat(p.perUserPerHour()).isEqualTo(20);
        assertThat(p.perUserPerMinute()).isEqualTo(8);
        assertThat(p.concurrent()).isEqualTo(2);
        assertThat(p.toString()).contains("accessKey=<unset>");
    }

    @ParameterizedTest
    @ValueSource(strings = {"connect-timeout=50ms", "request-timeout=11s", "max-response-bytes=1023",
        "global-per-hour=1", "search-ceiling=46", "per-user-per-hour=1", "per-user-per-minute=1", "concurrent=0"})
    void limitsOutOfRangeStopTheStartNamingTheSetting(String property) {
        runner.withPropertyValues("tripsync.unsplash." + property).run(context -> assertThat(context)
                .getFailure().rootCause().hasMessageContaining("tripsync.unsplash." + property.split("=")[0]));
    }

    /**
     * application.yml reads the repo-root .env, which may hold a real key: the test override must blank it, and the
     * application configuration must still take it from the environment.
     */
    @Test
    void testsNeverInheritTheRealKeyWhileTheApplicationTakesItFromTheEnvironment() throws Exception {
        Properties override = PropertiesLoaderUtils.loadProperties(
                new ClassPathResource("config/application.properties"));
        var application = new YamlPropertySourceLoader()
                .load("application", new ClassPathResource("application.yml"));

        assertThat(override.getProperty("tripsync.unsplash.access-key")).isEmpty();
        assertThat(String.valueOf(application.get(0).getProperty("tripsync.unsplash.access-key")))
                .isEqualTo("${UNSPLASH_ACCESS_KEY:}");
    }
}
