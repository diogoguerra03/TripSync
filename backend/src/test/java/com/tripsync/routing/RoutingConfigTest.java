package com.tripsync.routing;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.env.PropertySource;
import org.springframework.core.io.ClassPathResource;

/** How routing is wired: the key it shares with place search, and the budgets that must fit the plan. */
class RoutingConfigTest {

    private final ApplicationContextRunner context =
            new ApplicationContextRunner().withUserConfiguration(RoutingConfig.class);

    @Test
    void withoutAKeyRoutingIsUnavailableAndWithOneItIsGeoapifys() {
        context.run(c -> assertThat(c.getBean(RoutingProvider.class))
                .isInstanceOf(NotConfiguredRoutingProvider.class));
        context.withPropertyValues("tripsync.routing.api-key=replace_me").run(c -> assertThat(
                c.getBean(RoutingProvider.class)).isInstanceOf(NotConfiguredRoutingProvider.class));
        context.withPropertyValues("tripsync.routing.api-key=" + RoutingTestSupport.FAKE_KEY).run(c -> assertThat(
                c.getBean(RoutingProvider.class)).isInstanceOf(GeoapifyRoutingProvider.class));
    }

    @Test
    void startupFailsWhenTheThreeBudgetsAndTheReserveExceedThePlan() {
        context.run(c -> assertThat(c).hasNotFailed()); // 1300 + 1100 + 300 + 300 = 3000
        context.withPropertyValues("tripsync.places.daily-budget=2500")
                .run(c -> assertThat(c).hasFailed());
        context.withPropertyValues("tripsync.places.daily-budget=1301")
                .run(c -> assertThat(c).hasFailed());
        context.withPropertyValues("tripsync.routing.daily-budget=1101")
                .run(c -> assertThat(c).hasFailed());
        context.withPropertyValues("tripsync.candidates.daily-budget=301")
                .run(c -> assertThat(c).getFailure().rootCause().hasMessageContaining("tripsync.candidates.daily-budget")
                        .hasMessageContaining("tripsync.places.daily-budget")
                        .hasMessageContaining("tripsync.routing.reserve-credits"));
        context.withPropertyValues("tripsync.routing.reserve-credits=0",
                "tripsync.candidates.daily-budget=600").run(c -> assertThat(c).hasNotFailed());
        context.withPropertyValues("tripsync.places.daily-budget=1000", "tripsync.candidates.daily-budget=600")
                .run(c -> assertThat(c).hasNotFailed());
    }

    @Test
    void theApplicationReusesThePlaceSearchKeyAndSplitsTheDailyCredits() throws IOException {
        List<PropertySource<?>> yaml =
                new YamlPropertySourceLoader().load("app", new ClassPathResource("application.yml"));
        PropertySource<?> source = yaml.get(0);

        assertThat(source.getProperty("tripsync.routing.api-key")).hasToString("${tripsync.places.api-key:}");
        assertThat(source.getProperty("tripsync.places.daily-budget")).hasToString("1300");
        assertThat(source.getProperty("tripsync.routing.daily-budget")).hasToString("1100");
        assertThat(source.getProperty("tripsync.candidates.daily-budget")).hasToString("300");
        assertThat(source.getProperty("tripsync.routing.reserve-credits")).hasToString("300");
        assertThat(source.getProperty("tripsync.routing.cache-ttl")).hasToString("24h");
    }
}
