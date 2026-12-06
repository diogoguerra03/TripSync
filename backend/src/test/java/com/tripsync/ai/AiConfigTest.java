package com.tripsync.ai;

import static com.tripsync.ai.AiTestSupport.FAKE_KEY;
import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.ClassPathResource;

@ExtendWith(OutputCaptureExtension.class)
class AiConfigTest {

    /** Without the machine's environment variables: a developer's switch or key must not change these tests. */
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withInitializer(context -> context.getEnvironment().getPropertySources()
                    .remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME))
            .withUserConfiguration(AiConfig.class);

    @Test
    void itIsOffByDefaultEvenWithAKey() {
        runner.withPropertyValues("tripsync.ai.api-key=" + FAKE_KEY).run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(AiProvider.class)).isInstanceOf(NotConfiguredAiProvider.class);
            assertThat(context.getBean(AiService.class).available()).isFalse();
        });
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "your_key_here_replace_me"})
    void switchedOnWithoutAKeyItStaysUnavailable(String key, CapturedOutput output) {
        runner.withPropertyValues("tripsync.ai.enabled=true", "tripsync.ai.api-key=" + key).run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(AiProvider.class)).isInstanceOf(NotConfiguredAiProvider.class);
        });
        assertThat(output.getAll()).contains("GOOGLE_GEMINI_API_KEY is not set");
    }

    @Test
    void switchedOnWithAKeyItUsesGeminiAndNeverPrintsTheKey(CapturedOutput output) {
        runner.withPropertyValues("tripsync.ai.enabled=true", "tripsync.ai.api-key=" + FAKE_KEY).run(context -> {
            assertThat(context.getBean(AiProvider.class)).isInstanceOf(GeminiAiProvider.class);
            assertThat(context.getBean(AiService.class).available()).isTrue();
            assertThat(context.getBean(AiProperties.class).toString())
                    .contains("apiKey=***").doesNotContain(FAKE_KEY);
        });
        assertThat(output.getAll()).contains("AI is enabled").doesNotContain(FAKE_KEY);
    }

    @Test
    void theDefaults() {
        AiProperties p = new AiProperties(null, null, null, null, null, null, null, null, null, null, null, null,
                null, null, null, null, null);
        p.validate();

        assertThat(p.enabled()).isFalse();
        assertThat(p.model()).isEqualTo("gemini-3.5-flash-lite");
        assertThat(p.thinkingLevel()).isEqualTo("minimal");
        assertThat(p.connectTimeout()).isEqualTo(Duration.ofSeconds(2));
        assertThat(p.requestTimeout()).isEqualTo(Duration.ofSeconds(45));
        assertThat(p.maxRequestBytes()).isEqualTo(32_768);
        assertThat(p.maxResponseBytes()).isEqualTo(131_072);
        assertThat(p.maxOutputTokens()).isEqualTo(4096);
        assertThat(p.perUserPerMinute()).isEqualTo(2);
        assertThat(p.perUserPerDay()).isEqualTo(5);
        assertThat(p.globalPerMinute()).isEqualTo(10);
        assertThat(p.globalPerDay()).isEqualTo(50);
        assertThat(p.perUserConcurrent()).isEqualTo(1);
        assertThat(p.globalConcurrent()).isEqualTo(2);
        assertThat(p.perUserTokensPerDay()).isEqualTo(100_000L);
        assertThat(p.globalTokensPerDay()).isEqualTo(300_000L);
        assertThat(p.toString()).contains("apiKey=<unset>");
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "model=Gemini Pro", "model=../models", "model=a/b", "thinking-level=xhigh", "thinking-level=none",
        "connect-timeout=50ms", "connect-timeout=11s", "request-timeout=50ms", "request-timeout=61s",
        "max-request-bytes=1023", "max-request-bytes=131073", "max-response-bytes=1023",
        "max-response-bytes=1048577", "max-output-tokens=63", "max-output-tokens=16385", "per-user-per-minute=0",
        "per-user-per-minute=61", "per-user-per-day=0", "per-user-per-day=1001", "global-per-minute=0",
        "global-per-minute=601", "global-per-day=0", "global-per-day=10001", "per-user-concurrent=0",
        "per-user-concurrent=11", "global-concurrent=0", "global-concurrent=51", "per-user-tokens-per-day=0",
        "global-tokens-per-day=0", "per-user-tokens-per-day=36863"
    })
    void settingsOutOfRangeStopTheStartNamingTheSettingEvenWhenOff(String property) {
        runner.withPropertyValues("tripsync.ai." + property).run(context -> assertThat(context)
                .getFailure().rootCause().hasMessageContaining("tripsync.ai." + property.split("=")[0]));
    }

    @Test
    void theGlobalTokenBudgetIsNotBelowAUsers() {
        runner.withPropertyValues("tripsync.ai.global-tokens-per-day=50000").run(context -> assertThat(context)
                .getFailure().rootCause().hasMessageContaining("global-tokens-per-day"));
    }

    /** The test override hides these lines everywhere else. */
    @Test
    void theApplicationConfigurationTakesTheKeyAndTheSwitchFromTheEnvironment() throws Exception {
        var source = new YamlPropertySourceLoader()
                .load("application", new ClassPathResource("application.yml")).get(0);

        assertThat(String.valueOf(source.getProperty("tripsync.ai.api-key"))).isEqualTo("${GOOGLE_GEMINI_API_KEY:}");
        assertThat(String.valueOf(source.getProperty("tripsync.ai.enabled")))
                .isEqualTo("${TRIPSYNC_AI_ENABLED:false}");
        assertThat(String.valueOf(source.getProperty("tripsync.ai.model"))).isEqualTo("gemini-3.5-flash-lite");
    }

    /** What application.yml says is what the code would default to. */
    @Test
    void theApplicationConfigurationPassesValidationAsWritten() throws Exception {
        var yaml = new YamlPropertySourceLoader().load("application", new ClassPathResource("application.yml")).get(0);

        runner.withInitializer(context -> context.getEnvironment().getPropertySources().addLast(yaml)).run(context -> {
            assertThat(context).hasNotFailed();
            AiProperties bound = context.getBean(AiProperties.class);
            assertThat(bound).isEqualTo(new AiProperties(null, null, null, null, null, null, null, null, null, null,
                    null, null, null, null, null, null, null));
        });
    }
}
