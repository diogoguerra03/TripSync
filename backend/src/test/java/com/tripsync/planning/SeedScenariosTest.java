package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.tripsync.testsupport.TestDatabase;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The local demo data (scripts/seed/seed-data.sql), run against the migrated schema and read back through the real
 * Insights and day-order routes. It runs the data file only, on the test database: the guard and the command line
 * are covered by scripts/seed/seed.test.mjs. Nothing here calls a provider.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.places.api-key=",
        "tripsync.routing.api-key=",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.datasource.hikari.maximum-pool-size=3",
        "spring.config.import=" // do not load the repo-root .env
})
@AutoConfigureMockMvc
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class SeedScenariosTest {

    private static final JsonMapper JSON = new JsonMapper();
    private static final java.time.LocalDate BASE = java.time.LocalDate.of(2030, 3, 4);

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;
    @Autowired
    MockMvc mockMvc;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    DataSource dataSource;

    private UUID user;

    @BeforeEach
    void seeded() throws Exception {
        user = UUID.randomUUID();
        jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Seed QA')", user, user + "@example.com");
        runSeed();
    }

    @AfterEach
    void removeOnlyThisAccountsRows() {
        jdbc.update("DELETE FROM trips WHERE owner_id = ?", user);
        jdbc.update("DELETE FROM users WHERE id = ?", user);
    }

    private void runSeed() throws Exception {
        String sql = Files.readString(Path.of("..", "scripts", "seed", "seed-data.sql"), StandardCharsets.UTF_8);
        try (Connection c = dataSource.getConnection()) {
            c.setAutoCommit(false);
            try (PreparedStatement set = c.prepareStatement(
                    "SELECT set_config('seed.user_id', ?, true), set_config('seed.base_date', ?, true)")) {
                set.setString(1, user.toString());
                set.setString(2, BASE.toString());
                set.execute();
            }
            try (Statement s = c.createStatement()) {
                s.execute(sql);
            }
            c.commit();
        }
    }

    private UUID trip(String namePrefix) {
        return jdbc.queryForObject("SELECT id FROM trips WHERE owner_id = ? AND name LIKE ?", UUID.class, user,
                namePrefix + "%");
    }

    private ResultActions send(org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder request)
            throws Exception {
        return mockMvc.perform(request.with(jwt().jwt(j -> j.subject(user.toString())
                .claim("email", user + "@example.com"))));
    }

    private JsonNode insights(String tripName) throws Exception {
        ResultActions r = send(get("/api/v1/trips/" + trip(tripName) + "/insights"));
        assertThat(r.andReturn().getResponse().getStatus()).isEqualTo(200);
        return JSON.readTree(r.andReturn().getResponse().getContentAsString());
    }

    private JsonNode suggestion(String tripName, int day) throws Exception {
        ResultActions r = send(post("/api/v1/trips/" + trip(tripName) + "/day-order-suggestions")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"date\":\"" + BASE.plusDays(daysFromBase(tripName) + day) + "\"}"));
        assertThat(r.andReturn().getResponse().getStatus()).as(r.andReturn().getResponse().getContentAsString())
                .isEqualTo(200);
        return JSON.readTree(r.andReturn().getResponse().getContentAsString());
    }

    private static int daysFromBase(String tripName) {
        return tripName.startsWith("Edinburgh") ? 14 : tripName.startsWith("Summer") ? 56 : 0;
    }

    private static List<String> codes(JsonNode response) {
        List<String> codes = new ArrayList<>();
        response.get("insights").forEach(i -> codes.add(i.get("code").asString()));
        return codes;
    }

    private static JsonNode first(JsonNode response, String code) {
        for (JsonNode insight : response.get("insights")) {
            if (insight.get("code").asString().equals(code)) {
                return insight;
            }
        }
        throw new AssertionError("no " + code);
    }

    private static List<String> dates(JsonNode array) {
        List<String> out = new ArrayList<>();
        array.forEach(d -> out.add(d.asString()));
        return out;
    }

    @Test
    void lisbonGivesExactlyTheIntendedInsights() throws Exception {
        JsonNode lisbon = insights("Spring in Lisbon");

        assertThat(codes(lisbon)).containsExactlyInAnyOrder("BUDGET_EXCEEDED", "BOOKING_DATE_MISMATCH",
                "CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY", "OVERLAPPING_ACTIVITIES", "ACTIVITIES_WITHOUT_LOCATION",
                "EMPTY_DAYS");
        assertThat(dates(first(lisbon, "EMPTY_DAYS").get("dates"))).containsExactly(BASE.plusDays(3).toString());
        assertThat(first(lisbon, "ACTIVITIES_WITHOUT_LOCATION").get("date").asString())
                .isEqualTo(BASE.plusDays(1).toString());
        assertThat(first(lisbon, "OVERLAPPING_ACTIVITIES").get("date").asString())
                .isEqualTo(BASE.plusDays(2).toString());
        JsonNode budget = first(lisbon, "BUDGET_EXCEEDED").get("details");
        assertThat(budget.get("budgetMinor").asLong()).isEqualTo(60000);
        assertThat(budget.get("spentMinor").asLong()).isEqualTo(69650);
    }

    @Test
    void lisbonDayOneOptimizesAndDayTwoIsBlockedByTheMissingLocation() throws Exception {
        JsonNode one = suggestion("Spring in Lisbon", 0);
        assertThat(one.get("status").asString()).isEqualTo("SUGGESTED");
        assertThat(one.get("savedMeters").asLong()).isGreaterThan(300);

        JsonNode two = suggestion("Spring in Lisbon", 1);
        assertThat(two.get("status").asString()).isEqualTo("NOT_APPLICABLE");
        assertThat(two.get("reason").asString()).isEqualTo("MISSING_LOCATION");
        UUID stroll = jdbc.queryForObject("SELECT id FROM activities WHERE title = 'Evening stroll through Alfama' "
                + "AND trip_id = ?", UUID.class, trip("Spring in Lisbon"));
        assertThat(dates(two.get("blockingActivityIds"))).containsExactly(stroll.toString());
    }

    @Test
    void edinburghHasNoInsightsAtAll() throws Exception {
        assertThat(insights("Edinburgh City Break").get("insights")).isEmpty();
    }

    @Test
    void romeOnlyReportsItsThreeEmptyDaysAndPortoNothing() throws Exception {
        JsonNode rome = insights("Summer in Rome");
        assertThat(codes(rome)).containsExactly("EMPTY_DAYS");
        assertThat(dates(first(rome, "EMPTY_DAYS").get("dates"))).containsExactly(
                BASE.plusDays(56 + 4).toString(), BASE.plusDays(56 + 5).toString(), BASE.plusDays(56 + 6).toString());

        assertThat(insights("Weekend in Porto").get("insights")).isEmpty();
        // Rome's third day holds three untimed, located stops: a real optimization input for later
        assertThat(suggestion("Summer in Rome", 2).get("reason").asString()).isNotEqualTo("MISSING_LOCATION");
    }

    @Test
    void theSeedIsComplete() {
        assertThat(jdbc.queryForObject("SELECT count(*) FROM trips WHERE owner_id = ?", Integer.class, user))
                .isEqualTo(4);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM expenses e JOIN trips t ON t.id = e.trip_id "
                + "WHERE t.owner_id = ? AND t.name LIKE 'Edinburgh%'", Integer.class, user)).isEqualTo(9);
    }
}
