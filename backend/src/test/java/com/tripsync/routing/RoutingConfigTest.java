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
    void startupFailsWhenTheTwoBudgetsAndTheReserveExceedThePlan() {
        context.withPropertyValues("tripsync.places.daily-budget=2500")
                .run(c -> assertThat(c).hasFailed());
        context.withPropertyValues("tripsync.routing.daily-budget=1201")
                .run(c -> assertThat(c).hasFailed());
        context.withPropertyValues("tripsync.places.daily-budget=1500")
                .run(c -> assertThat(c).hasNotFailed());
    }

    @Test
    void theApplicationReusesThePlaceSearchKeyAndSplitsTheDailyCredits() throws IOException {
        List<PropertySource<?>> yaml =
                new YamlPropertySourceLoader().load("app", new ClassPathResource("application.yml"));
        PropertySource<?> source = yaml.get(0);

        assertThat(source.getProperty("tripsync.routing.api-key")).hasToString("${tripsync.places.api-key:}");
        assertThat(source.getProperty("tripsync.places.daily-budget")).hasToString("1500");
        assertThat(source.getProperty("tripsync.routing.daily-budget")).hasToString("1200");
        assertThat(source.getProperty("tripsync.routing.reserve-credits")).hasToString("300");
        assertThat(source.getProperty("tripsync.routing.cache-ttl")).hasToString("24h");
    }
}
