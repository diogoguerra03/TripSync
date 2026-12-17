package com.tripsync.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.booking.BookingSchedule;
import com.tripsync.booking.BookingService;
import com.tripsync.checklist.ChecklistService;
import com.tripsync.expense.CancellationService;
import com.tripsync.expense.ExpenseService;
import com.tripsync.expense.ExpenseStore;
import com.tripsync.expense.FinanceService;
import com.tripsync.expense.SettlementService;
import com.tripsync.expense.SettlementStore;
import com.tripsync.expense.TripSpending;
import com.tripsync.invitation.InvitationRepository;
import com.tripsync.invitation.InvitationService;
import com.tripsync.invitation.InviteeInvitationService;
import com.tripsync.itinerary.ActivityService;
import com.tripsync.itinerary.ItineraryAdditions;
import com.tripsync.itinerary.ItineraryOrdering;
import com.tripsync.itinerary.ItineraryStops;
import com.tripsync.planning.InsightService;
import com.tripsync.planning.SuggestionApplicationService;
import com.tripsync.trip.TripAccess;
import com.tripsync.trip.TripCovers;
import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripJoiner;
import com.tripsync.trip.TripMemberService;
import com.tripsync.trip.TripOwnership;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import com.tripsync.user.UserService;
import com.tripsync.user.UsernameService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** Full application context, offline and without a database (JPA/Flyway/DataSource excluded). */
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "tripsync.auth.email-verification.publishable-key=", // explicitly unset, whatever the local .env says
        // Stands for a developer's real key, present or not: src/test/resources/config must win over it.
        "GEOAPIFY_API_KEY=sentinel-not-a-key",
        "UNSPLASH_ACCESS_KEY=sentinel-not-a-key",
        "GOOGLE_GEMINI_API_KEY=sentinel-not-a-key",
        "TRIPSYNC_AI_ENABLED=true",
        "spring.autoconfigure.exclude="
                + "org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration,"
                + "org.springframework.boot.jdbc.autoconfigure.DataSourceTransactionManagerAutoConfiguration,"
                + "org.springframework.boot.hibernate.autoconfigure.HibernateJpaAutoConfiguration,"
                + "org.springframework.boot.flyway.autoconfigure.FlywayAutoConfiguration,"
                + "org.springframework.boot.data.jpa.autoconfigure.JpaRepositoriesAutoConfiguration"
})
@AutoConfigureMockMvc
class ApplicationContextSecurityTest {

    @Autowired
    private MockMvc mockMvc;

    // UserService, TripService, TripMemberService and TripAccess need JPA, which this offline test excludes.
    @MockitoBean
    private UserService userService;

    @MockitoBean
    private UsernameService usernameService; // needs UserRepository (JPA)

    @MockitoBean
    private TripService tripService;

    @MockitoBean
    private TripMemberService tripMemberService;

    @MockitoBean
    private TripAccess tripAccess;

    @MockitoBean
    private TripOwnership tripOwnership;

    @MockitoBean
    private TripJoiner tripJoiner;

    @MockitoBean
    private com.tripsync.email.EmailOutbox emailOutbox; // needs a JdbcClient

    @MockitoBean
    private TripCovers tripCovers; // needs TripRepository (JPA)

    @MockitoBean
    private TripParticipation tripParticipation;

    @MockitoBean
    private ActivityService activityService; // needs ActivityRepository (JPA)

    @MockitoBean
    private ItineraryStops itineraryStops; // needs ActivityRepository (JPA)

    @MockitoBean
    private ItineraryOrdering itineraryOrdering; // needs ActivityRepository and a transaction manager (JPA)

    @MockitoBean
    private BookingService bookingService; // needs BookingRepository (JPA)

    @MockitoBean
    private ChecklistService checklistService; // needs the checklist repositories (JPA)

    @MockitoBean
    private ExpenseStore expenseStore; // needs ExpenseRepository and TripParticipantRepository (JPA)

    @MockitoBean
    private ExpenseService expenseService; // the same

    @MockitoBean
    private FinanceService financeService; // the same

    @MockitoBean
    private SettlementStore settlementStore; // needs SettlementRepository (JPA)

    @MockitoBean
    private SettlementService settlementService; // the same

    @MockitoBean
    private CancellationService cancellationService; // the same

    @MockitoBean
    private TripFinances tripFinances; // needs TripRepository (JPA)

    @MockitoBean
    private BookingSchedule bookingSchedule; // needs BookingRepository (JPA)

    @MockitoBean
    private TripSpending tripSpending; // needs ExpenseRepository (JPA)

    @MockitoBean
    private InsightService insightService; // needs a transaction manager (JPA)

    @MockitoBean
    private ItineraryAdditions itineraryAdditions; // needs ActivityRepository (JPA)

    @MockitoBean
    private SuggestionApplicationService suggestionApplicationService; // needs a transaction manager and a JdbcTemplate

    @MockitoBean
    private InvitationService invitationService;

    @MockitoBean
    private InviteeInvitationService inviteeInvitationService; // needs a TransactionTemplate

    @MockitoBean
    private InvitationRepository invitationRepository; // needs a JdbcClient, which this test excludes

    @Autowired
    private JwtDecoder jwtDecoder;

    @Autowired
    private EmailVerification emailVerification;

    @Test
    void contextLoadsOfflineWithLazyJwks() {
        assertThat(jwtDecoder).isNotNull();
    }

    @Test
    void emailVerificationBeanIsWiredWithoutNetworkAccess() {
        // real wiring: the throttled decorator around the fail-closed "not configured" verifier
        assertThat(emailVerification).isInstanceOf(ThrottledEmailVerification.class);
        assertThat(((ThrottledEmailVerification) emailVerification).delegate())
                .isInstanceOf(NotConfiguredEmailVerification.class);
        org.junit.jupiter.api.Assertions.assertThrows(EmailVerificationException.class,
                () -> emailVerification.verify("t", java.util.UUID.randomUUID()));
    }

    @Autowired
    private org.springframework.core.env.Environment environment;

    @Autowired
    private org.springframework.context.ApplicationContext context;

    /**
     * This context imports the repo-root .env like the running application. Whatever key is there, tests must not
     * have it (src/test/resources/config), so no test can call the real place provider.
     */
    @Test
    void theApplicationStartsWithoutAPlaceProviderWhateverTheLocalEnvFileSays() {
        String key = environment.getProperty("tripsync.places.api-key");
        // A boolean on purpose: a failure must not print what it found.
        assertThat(key == null || key.isEmpty()).as("no provider key is visible to tests").isTrue();
        assertThat(context.getBean("placeProvider").getClass().getSimpleName()).isEqualTo("NotConfiguredPlaceProvider");
        assertThat(context.getBean("routingProvider").getClass().getSimpleName())
                .isEqualTo("NotConfiguredRoutingProvider");
    }

    @Test
    void theApplicationStartsWithoutACoverProviderWhateverTheLocalEnvFileSays() {
        String key = environment.getProperty("tripsync.unsplash.access-key");
        // A boolean on purpose: a failure must not print what it found.
        assertThat(key == null || key.isEmpty()).as("no provider key is visible to tests").isTrue();
        assertThat(context.getBean("coverProvider").getClass().getSimpleName()).isEqualTo("NotConfiguredCoverProvider");
    }

    /** Off in tests even when the environment or the local .env switches AI on and has a key. */
    @Test
    void theApplicationStartsWithoutAnAiProviderWhateverTheLocalEnvFileSays() {
        String key = environment.getProperty("tripsync.ai.api-key");
        assertThat(key == null || key.isEmpty()).as("no provider key is visible to tests").isTrue();
        assertThat(environment.getProperty("tripsync.ai.enabled")).isEqualTo("false");
        assertThat(context.getBean("aiProvider").getClass().getSimpleName()).isEqualTo("NotConfiguredAiProvider");
    }

    /** The foundation adds nothing that can be called from outside. */
    @Test
    void noEndpointBelongsToTheAiPackage() {
        var mappings = context.getBean("requestMappingHandlerMapping",
                org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping.class);
        assertThat(mappings.getHandlerMethods()).isNotEmpty().allSatisfy((mapping, method) ->
                assertThat(method.getBeanType().getPackageName()).isNotEqualTo("com.tripsync.ai"));
    }

    @Test
    void placeSearchRequiresAuthentication() throws Exception {
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .post("/api/v1/trips/44444444-4444-4444-4444-444444444444/places/search"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void actuatorHealthIsPublic() throws Exception {
        mockMvc.perform(get("/actuator/health")).andExpect(status().isOk());
    }

    @Test
    void apiHealthIsPublic() throws Exception {
        mockMvc.perform(get("/api/v1/health")).andExpect(status().isOk());
    }

    @Test
    void otherActuatorEndpointsAndApiRequireAuth() throws Exception {
        mockMvc.perform(get("/actuator/info")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/trips")).andExpect(status().isUnauthorized());
    }

    @Test
    void inviteeEndpointsRequireAValidTokenBeforeAnythingElse() throws Exception {
        String id = "44444444-4444-4444-4444-444444444444";
        mockMvc.perform(get("/api/v1/invitations")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/invitations/" + id)).andExpect(status().isUnauthorized());
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/v1/invitations/" + id + "/accept"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/invitations").header("Authorization", "Bearer not-a-jwt"))
                .andExpect(status().isUnauthorized());
        org.mockito.Mockito.verifyNoInteractions(inviteeInvitationService);
    }
}
