package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.tripsync.auth.EmailVerificationException;
import com.tripsync.testsupport.ControllableEmailVerification;
import com.tripsync.testsupport.TestDatabase;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.web.ErrorResponseException;

/**
 * Username claim/change against real PostgreSQL (unique index, SQLState, atomic UPDATE predicates, concurrency).
 * The service under test is built here with a {@link MutableClock} over the REAL repository, so the cooldown
 * boundary is exact; the HTTP tests use the application's own beans. Database source and guard: see
 * {@link TestDatabase}. Every test uses random ids and names and deletes only the rows it created.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.config.import="
})
@AutoConfigureMockMvc
@Import(ControllableEmailVerification.Config.class)
class UsernameDbTest {

    private static final Duration COOLDOWN = Duration.ofDays(30);
    private static final Instant T0 = Instant.parse("2026-06-01T12:00:00.123456Z");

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
    UserRepository repo;

    @Autowired
    UserService userService;

    @Autowired
    ReservedUsernames reserved;

    @Autowired
    ControllableEmailVerification emails;

    private final MutableClock clock = new MutableClock(T0);
    private final List<UUID> created = new ArrayList<>();
    private UsernameService service;

    @BeforeEach
    void setUp() {
        emails.reset();
        service = new UsernameService(emails, userService, repo, reserved,
                new UsernameThrottle(new UsernameThrottleProperties(300, 10_000, 10_000), clock), clock);
    }

    @AfterEach
    void cleanUp() {
        for (UUID id : created) {
            jdbc.update("DELETE FROM users WHERE id = ?", id);
        }
        created.clear();
    }

    // ---- helpers

    private UUID newUser() {
        UUID id = UUID.randomUUID();
        created.add(id);
        emails.verified(id, id + "@example.com");
        return id;
    }

    private static String name() {
        return "u" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }

    private static Jwt tokenOf(UUID id) {
        return Jwt.withTokenValue("tok").header("alg", "none").subject(id.toString())
                .claim("email", id + "@example.com").build();
    }

    private User set(UUID id, String username) {
        return service.setUsername(tokenOf(id), username);
    }

    private static ErrorResponseException problem(Throwable t) {
        assertThat(t).isInstanceOf(ErrorResponseException.class);
        return (ErrorResponseException) t;
    }

    private static Object code(Throwable t) {
        return problem(t).getBody().getProperties().get("code");
    }

    private String storedUsername(UUID id) {
        return jdbc.queryForObject("SELECT username FROM users WHERE id = ?", String.class, id);
    }

    private Instant storedChangedAt(UUID id) {
        Timestamp ts = jdbc.queryForObject("SELECT username_changed_at FROM users WHERE id = ?", Timestamp.class, id);
        return ts == null ? null : ts.toInstant();
    }

    private static RequestPostProcessor httpToken(UUID id) {
        return jwt().jwt(j -> j.subject(id.toString()).claim("email", id + "@example.com"));
    }

    /** Runs the tasks at the same instant (barrier) and returns each result or thrown Throwable. */
    private static List<Object> race(List<Callable<Object>> tasks) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(tasks.size());
        try {
            CyclicBarrier barrier = new CyclicBarrier(tasks.size());
            List<Future<Object>> futures = new ArrayList<>();
            for (Callable<Object> task : tasks) {
                futures.add(pool.submit(() -> {
                    barrier.await(10, TimeUnit.SECONDS);
                    try {
                        return task.call();
                    } catch (Throwable t) {
                        return t;
                    }
                }));
            }
            List<Object> results = new ArrayList<>();
            for (Future<Object> f : futures) {
                results.add(f.get(30, TimeUnit.SECONDS));
            }
            return results;
        } finally {
            pool.shutdownNow();
        }
    }

    // ---- first claim

    @Test
    void firstClaimStoresTheNameAndLeavesChangedAtNull() {
        UUID id = newUser();
        String n = name();

        User result = set(id, n);

        assertThat(result.getUsername()).isEqualTo(n);
        assertThat(result.getUsernameChangedAt()).isNull();
        assertThat(storedUsername(id)).isEqualTo(n);
        assertThat(storedChangedAt(id)).isNull();
    }

    @Test
    void reservedNameIsRejectedAndNothingIsStored() {
        UUID id = newUser();

        Throwable t = catchThrowable(() -> set(id, "admin"));

        assertThat(code(t)).isEqualTo("username_unavailable");
        assertThat(storedUsername(id)).isNull();
    }

    @Test
    void takenNameIsRejectedWithTheSameAnswerAsReservedAndHoldsNoOwnerData() {
        UUID owner = newUser();
        UUID other = newUser();
        String n = name();
        set(owner, n);

        ErrorResponseException taken = problem(catchThrowable(() -> set(other, n)));
        ErrorResponseException reservedAnswer = problem(catchThrowable(() -> set(other, "admin")));

        assertThat(taken.getStatusCode().value()).isEqualTo(409);
        assertThat(taken.getBody()).isEqualTo(reservedAnswer.getBody());
        assertThat(taken.getBody().toString()).doesNotContain(owner.toString()).doesNotContain(n);
        assertThat(storedUsername(other)).isNull();
        assertThat(storedUsername(owner)).isEqualTo(n);
    }

    @Test
    void takenNameIsCaseInsensitiveBecauseInputIsFolded() {
        UUID owner = newUser();
        UUID other = newUser();
        String n = name();
        set(owner, n);

        assertThat(code(catchThrowable(() -> set(other, n.toUpperCase())))).isEqualTo("username_unavailable");
    }

    @Test
    void theRealUniqueViolationIsRecognisedAsTheUsernameIndexAndOnlyThat() {
        UUID a = newUser();
        UUID b = newUser();
        String n = name();
        userService.getOrProvision(CurrentIdentity.from(tokenOf(a)));
        userService.getOrProvision(CurrentIdentity.from(tokenOf(b)));
        repo.claimUsername(a, n);

        DataIntegrityViolationException e = (DataIntegrityViolationException) catchThrowable(() -> repo.claimUsername(b, n));

        assertThat(e).isNotNull();
        assertThat(UsernameService.isUsernameUniqueViolation(e)).isTrue();
        // a different 23505 (the primary key) and a CHECK failure (23514) are NOT the username race
        Throwable pk = catchThrowable(() -> jdbc.update("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'X')",
                a, "dup-" + a + "@example.com"));
        assertThat(pk).isNotNull();
        assertThat(UsernameService.isUsernameUniqueViolation(pk)).isFalse();
        Throwable check = catchThrowable(() -> jdbc.update("UPDATE users SET username = 'AB' WHERE id = ?", b));
        assertThat(check).isNotNull();
        assertThat(UsernameService.isUsernameUniqueViolation(check)).isFalse();
    }

    @Test
    void concurrentClaimsOfTheSameNameHaveExactlyOneWinner() throws Exception {
        String n = name();
        List<UUID> ids = new ArrayList<>();
        List<Callable<Object>> tasks = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            UUID id = newUser();
            ids.add(id);
            userService.getOrProvision(CurrentIdentity.from(tokenOf(id))); // rows exist: only the claim races
            tasks.add(() -> set(id, n));
        }

        List<Object> results = race(tasks);

        assertThat(results.stream().filter(r -> r instanceof User)).hasSize(1);
        assertThat(results.stream().filter(r -> r instanceof Throwable).map(r -> code((Throwable) r)))
                .hasSize(7).containsOnly("username_unavailable");
        assertThat(ids.stream().filter(id -> n.equals(storedUsername(id)))).hasSize(1);
    }

    // ---- same name

    @Test
    void sameNameIsIdempotentDuringTheCooldownAndDoesNotTouchChangedAt() {
        UUID id = newUser();
        String first = name();
        String second = name();
        set(id, first);
        set(id, second);
        Instant changedAt = storedChangedAt(id);
        assertThat(changedAt).isEqualTo(T0.truncatedTo(java.time.temporal.ChronoUnit.MICROS));

        clock.advance(Duration.ofDays(1));
        User again = set(id, second.toUpperCase());

        assertThat(again.getUsername()).isEqualTo(second);
        assertThat(storedChangedAt(id)).isEqualTo(changedAt);
    }

    @Test
    void sameNameWorksEvenIfTheHeldNameIsReservedNow() {
        UUID id = newUser();
        userService.getOrProvision(CurrentIdentity.from(tokenOf(id)));
        jdbc.update("UPDATE users SET username = 'admin' WHERE id = ?", id); // as if reserved after it was taken

        assertThat(set(id, "admin").getUsername()).isEqualTo("admin");
        assertThat(code(catchThrowable(() -> set(id, "support")))).isEqualTo("username_unavailable");
    }

    // ---- rename and cooldown

    @Test
    void firstRenameAfterTheClaimIsImmediateAndStartsTheCooldownOldNameIsFreeAtOnce() {
        UUID id = newUser();
        UUID other = newUser();
        String first = name();
        String second = name();
        set(id, first);

        User renamed = set(id, second);

        Instant now = T0.truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        assertThat(renamed.getUsername()).isEqualTo(second);
        assertThat(renamed.getUsernameChangedAt()).isEqualTo(now);
        assertThat(UserResponse.from(renamed).usernameChangeableAt()).isEqualTo(now.plus(COOLDOWN));
        assertThat(set(other, first).getUsername()).isEqualTo(first); // released immediately
    }

    @Test
    void secondRenameInsideTheWindowIsACooldownWithNextChangeAtAndExactBoundarySucceeds() {
        UUID id = newUser();
        String a = name();
        String b = name();
        String c = name();
        set(id, a);
        set(id, b);
        Instant changedAt = T0.truncatedTo(java.time.temporal.ChronoUnit.MICROS);

        clock.set(changedAt.plus(COOLDOWN).minus(Duration.ofNanos(1000))); // one microsecond early
        ErrorResponseException e = problem(catchThrowable(() -> set(id, c)));
        assertThat(code(e)).isEqualTo("username_change_cooldown");
        assertThat(e.getBody().getProperties()).containsEntry("nextChangeAt", changedAt.plus(COOLDOWN).toString());
        assertThat(storedUsername(id)).isEqualTo(b);
        assertThat(storedChangedAt(id)).isEqualTo(changedAt);

        clock.set(changedAt.plus(COOLDOWN)); // exactly at the boundary
        User renamed = set(id, c);
        assertThat(renamed.getUsername()).isEqualTo(c);
        assertThat(renamed.getUsernameChangedAt()).isEqualTo(changedAt.plus(COOLDOWN));
    }

    @Test
    void cooldownIsCheckedBeforeAvailabilityOfTheTargetName() {
        UUID id = newUser();
        UUID holder = newUser();
        String taken = name();
        set(holder, taken);
        set(id, name());
        set(id, name());

        assertThat(code(catchThrowable(() -> set(id, taken)))).isEqualTo("username_change_cooldown");
    }

    @Test
    void renameToATakenNameWhenEligibleIsUnavailableAndChangesNothing() {
        UUID id = newUser();
        UUID holder = newUser();
        String taken = name();
        String mine = name();
        set(holder, taken);
        set(id, mine);

        assertThat(code(catchThrowable(() -> set(id, taken)))).isEqualTo("username_unavailable");
        assertThat(storedUsername(id)).isEqualTo(mine);
        assertThat(storedChangedAt(id)).isNull();
    }

    @Test
    void concurrentRenamesToDifferentNamesCannotBypassTheCooldown() throws Exception {
        UUID id = newUser();
        set(id, name()); // claimed: the first rename is allowed, only one of them may win
        List<Callable<Object>> tasks = new ArrayList<>();
        List<String> targets = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            String target = name();
            targets.add(target);
            tasks.add(() -> set(id, target));
        }

        List<Object> results = race(tasks);

        assertThat(results.stream().filter(r -> r instanceof User)).hasSize(1);
        assertThat(results.stream().filter(r -> r instanceof Throwable).map(r -> code((Throwable) r)))
                .hasSize(7).containsOnly("username_change_cooldown");
        assertThat(targets).contains(storedUsername(id));
        assertThat(storedChangedAt(id)).isEqualTo(T0.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
    }

    @Test
    void doubleSubmitOfTheSameRenameSucceedsTwiceWithOneChange() throws Exception {
        UUID id = newUser();
        set(id, name());
        String target = name();

        List<Object> results = race(List.of(() -> set(id, target), () -> set(id, target), () -> set(id, target)));

        assertThat(results).allSatisfy(r -> assertThat(r).isInstanceOf(User.class));
        assertThat(storedUsername(id)).isEqualTo(target);
        assertThat(storedChangedAt(id)).isEqualTo(T0.truncatedTo(java.time.temporal.ChronoUnit.MICROS));
    }

    // ---- verification ordering and the HTTP path

    @Test
    void unverifiedEmailIs403AndNothingIsProvisionedOrStored() throws Exception {
        UUID id = UUID.randomUUID();
        created.add(id);
        emails.failing(id, EmailVerificationException.Reason.NOT_VERIFIED);

        mockMvc.perform(put("/api/v1/me/username").with(httpToken(id)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + name() + "\"}"))
                .andExpect(status().isForbidden());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, id)).isZero();
    }

    @Test
    void httpClaimThenMeThenRenameWithoutATransactionDuringVerification() throws Exception {
        UUID id = newUser();
        String first = name();
        String second = name();

        mockMvc.perform(get("/api/v1/me").with(httpToken(id)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value(org.hamcrest.Matchers.nullValue()))
                .andExpect(jsonPath("$.usernameRequired").value(true))
                .andExpect(jsonPath("$.usernameChangeableAt").value(org.hamcrest.Matchers.nullValue()));

        mockMvc.perform(put("/api/v1/me/username").with(httpToken(id)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + first.toUpperCase() + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(id.toString()))
                .andExpect(jsonPath("$.username").value(first))
                .andExpect(jsonPath("$.usernameRequired").value(false))
                .andExpect(jsonPath("$.usernameChangeableAt").value(org.hamcrest.Matchers.nullValue()));

        mockMvc.perform(put("/api/v1/me/username").with(httpToken(id)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + second + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value(second))
                .andExpect(jsonPath("$.usernameChangeableAt").isNotEmpty());

        mockMvc.perform(put("/api/v1/me/username").with(httpToken(id)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"" + name() + "\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("username_change_cooldown"))
                .andExpect(jsonPath("$.nextChangeAt").isNotEmpty());

        assertThat(emails.transactionActiveDuringCalls()).isNotEmpty().containsOnly(false);
    }

    @Test
    void httpValidationErrorsAreFieldErrorsWithoutTheInput() throws Exception {
        UUID id = newUser();

        mockMvc.perform(put("/api/v1/me/username").with(httpToken(id)).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"No Way!\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("username"))
                .andExpect(jsonPath("$.errors[0].message").value(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("No Way"))));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE username IS NOT NULL AND id = ?", Integer.class, id))
                .isZero();
    }
}
