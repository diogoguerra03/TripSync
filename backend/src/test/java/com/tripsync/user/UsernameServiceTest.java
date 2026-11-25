package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.tripsync.auth.EmailVerification;
import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.VerifiedEmail;
import java.io.StringReader;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.InOrder;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.ErrorResponseException;

class UsernameServiceTest {

    private static final UUID ID = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final Instant T0 = Instant.parse("2026-01-01T00:00:00Z");
    private static final Instant NOW = Instant.parse("2026-06-01T12:00:00.123456Z");
    private static final Duration THIRTY_DAYS = Duration.ofDays(30);

    private EmailVerification verification;
    private UserService users;
    private UserRepository repo;
    private UsernameThrottle throttle;
    private MutableClock clock;
    private UsernameService service;
    private Jwt jwt;

    @BeforeEach
    void setUp() {
        verification = mock(EmailVerification.class);
        users = mock(UserService.class);
        repo = mock(UserRepository.class);
        throttle = mock(UsernameThrottle.class);
        clock = new MutableClock(NOW);
        ReservedUsernames reserved = ReservedUsernames.parse(new StringReader("admin\nsupport\n"), "test");
        service = new UsernameService(verification, users, repo, reserved, throttle, clock);
        jwt = Jwt.withTokenValue("tok").header("alg", "none").subject(ID.toString()).claim("email", "me@example.com").build();
        when(verification.verify("tok", ID)).thenReturn(new VerifiedEmail(ID, "me@example.com"));
    }

    private static User user(String username, Instant changedAt) {
        return TestUsers.withUsername(TestUsers.user(ID, "me@example.com", "Me", T0, T0), username, changedAt);
    }

    private void currentUser(User user) {
        when(users.getOrProvision(any())).thenReturn(user);
    }

    private static ErrorResponseException problem(Throwable t) {
        assertThat(t).isInstanceOf(ErrorResponseException.class);
        return (ErrorResponseException) t;
    }

    private static Object code(Throwable t) {
        return problem(t).getBody().getProperties().get("code");
    }

    // ---- ordering

    @Test
    void verificationThenProvisionThenThrottleThenWrite() {
        currentUser(user(null, null));
        when(repo.claimUsername(ID, "bob")).thenReturn(1);
        when(repo.findById(ID)).thenReturn(Optional.of(user("bob", null)));

        service.setUsername(jwt, "bob");

        InOrder order = inOrder(verification, users, throttle, repo);
        order.verify(verification).verify("tok", ID);
        order.verify(users).getOrProvision(any());
        order.verify(throttle).acquire(ID);
        order.verify(repo).claimUsername(ID, "bob");
    }

    @Test
    void failedVerificationStopsBeforeAnyDatabaseOrThrottleWork() {
        when(verification.verify("tok", ID)).thenThrow(new EmailVerificationException(EmailVerificationException.Reason.NOT_VERIFIED));

        assertThat(catchThrowable(() -> service.setUsername(jwt, "bob"))).isInstanceOf(EmailVerificationException.class);

        verifyNoInteractions(users, throttle, repo);
    }

    @Test
    void verificationAnswerForAnotherUserOrWithoutEmailIsRefused() {
        when(verification.verify("tok", ID)).thenReturn(new VerifiedEmail(UUID.randomUUID(), "me@example.com"));
        assertThat(catchThrowable(() -> service.setUsername(jwt, "bob"))).isInstanceOf(EmailVerificationException.class);
        when(verification.verify("tok", ID)).thenReturn(new VerifiedEmail(ID, " "));
        assertThat(catchThrowable(() -> service.setUsername(jwt, "bob"))).isInstanceOf(EmailVerificationException.class);
        when(verification.verify("tok", ID)).thenReturn(null);
        assertThat(catchThrowable(() -> service.setUsername(jwt, "bob"))).isInstanceOf(EmailVerificationException.class);
        verifyNoInteractions(users, throttle, repo);
    }

    @Test
    void throttledRequestWritesNothingEvenForInvalidOrSameNameInput() {
        currentUser(user("bob", null));
        org.mockito.Mockito.doThrow(new UsernameThrottledException(7)).when(throttle).acquire(ID);

        assertThat(catchThrowable(() -> service.setUsername(jwt, "bob"))).isInstanceOf(UsernameThrottledException.class);
        assertThat(catchThrowable(() -> service.setUsername(jwt, "!!"))).isInstanceOf(UsernameThrottledException.class);

        verifyNoInteractions(repo);
    }

    // ---- validation

    @ParameterizedTest
    @CsvSource(delimiter = '|', nullValues = "NULL", value = {
            "NULL|is required",
            "ab|must be 3 to 30 characters long",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|must be 3 to 30 characters long",
            "@bob|may only contain the letters a-z, digits, '.' and '_'",
            "bo b|may only contain the letters a-z, digits, '.' and '_'",
            "josé|may only contain the letters a-z, digits, '.' and '_'",
            ".bob|must not start or end with '.' or '_'",
            "bob_|must not start or end with '.' or '_'",
            "a..b|must not contain two '.' or '_' in a row",
            "123456|must contain at least one letter"})
    void invalidNamesAreFieldErrorsWithFixedMessagesAndNothingIsWritten(String input, String message) {
        currentUser(user(null, null));

        ErrorResponseException e = problem(catchThrowable(() -> service.setUsername(jwt, input)));

        assertThat(e.getStatusCode().value()).isEqualTo(400);
        assertThat(e.getBody().getProperties()).containsEntry("errors",
                List.of(Map.of("field", "username", "message", message)));
        assertThat(e.getBody().toString() + e.getMessage()).doesNotContain(input == null ? "\u0000" : input.strip());
        verifyNoInteractions(repo);
    }

    @Test
    void inputIsTrimmedAndLowercasedButAtSignIsNotStripped() {
        currentUser(user(null, null));
        when(repo.claimUsername(ID, "bob.smith")).thenReturn(1);
        when(repo.findById(ID)).thenReturn(Optional.of(user("bob.smith", null)));

        assertThat(service.setUsername(jwt, "  Bob.Smith\t").getUsername()).isEqualTo("bob.smith");
        assertThat(code(catchThrowable(() -> service.setUsername(jwt, "@bob")))).isNull(); // 400, no code
        verify(repo, never()).claimUsername(any(), eq("@bob"));
    }

    // ---- first claim

    @Test
    void firstClaimUsesTheClaimStatementOnlyAndNeverTouchesTheCooldown() {
        currentUser(user(null, null));
        when(repo.claimUsername(ID, "bob")).thenReturn(1);
        when(repo.findById(ID)).thenReturn(Optional.of(user("bob", null)));

        User result = service.setUsername(jwt, "bob");

        assertThat(result.getUsername()).isEqualTo("bob");
        assertThat(result.getUsernameChangedAt()).isNull();
        verify(repo, never()).renameUsername(any(), anyString(), any(), any());
    }

    @Test
    void reservedNameIsUnavailableAndNothingIsWritten() {
        currentUser(user(null, null));

        Throwable t = catchThrowable(() -> service.setUsername(jwt, "Admin"));

        assertThat(code(t)).isEqualTo("username_unavailable");
        assertThat(problem(t).getStatusCode().value()).isEqualTo(409);
        verify(repo, never()).claimUsername(any(), anyString());
        verify(repo, never()).renameUsername(any(), anyString(), any(), any());
    }

    @Test
    void reservedAndTakenShareTheSameExternalAnswer() {
        currentUser(user(null, null));
        when(repo.claimUsername(ID, "taken.name")).thenThrow(uniqueViolation("users_username_key"));

        ErrorResponseException reserved = problem(catchThrowable(() -> service.setUsername(jwt, "support")));
        ErrorResponseException taken = problem(catchThrowable(() -> service.setUsername(jwt, "taken.name")));

        assertThat(taken.getStatusCode()).isEqualTo(reserved.getStatusCode());
        assertThat(taken.getBody()).isEqualTo(reserved.getBody());
    }

    // ---- same name

    @Test
    void sameNameIsIdempotentDuringTheCooldownEvenIfNowReservedAndWritesNothing() {
        User held = user("admin", NOW.minus(Duration.ofDays(1))); // 'admin' was reserved after the user took it
        currentUser(held);

        User result = service.setUsername(jwt, "ADMIN");

        assertThat(result).isSameAs(held);
        verifyNoInteractions(repo);
        verify(throttle).acquire(ID); // still throttled
        verify(verification).verify("tok", ID); // still verified
    }

    // ---- rename

    @Test
    void renamePassesNowAndTheThirtyDayCutoffToTheAtomicStatement() {
        currentUser(user("bob", null));
        when(repo.renameUsername(any(), anyString(), any(), any())).thenReturn(1);
        when(repo.findById(ID)).thenReturn(Optional.of(user("rob", Instant.parse("2026-06-01T12:00:00.123456Z"))));

        service.setUsername(jwt, "rob");

        Instant now = NOW.truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        verify(repo).renameUsername(ID, "rob", now, now.minus(THIRTY_DAYS));
        verify(repo, never()).claimUsername(any(), anyString());
    }

    @Test
    void clockNanosAreTruncatedToTheColumnPrecision() {
        clock.set(Instant.parse("2026-06-01T12:00:00.123456789Z"));
        currentUser(user("bob", null));
        when(repo.renameUsername(any(), anyString(), any(), any())).thenReturn(1);
        when(repo.findById(ID)).thenReturn(Optional.of(user("rob", NOW)));

        service.setUsername(jwt, "rob");

        verify(repo).renameUsername(ID, "rob", Instant.parse("2026-06-01T12:00:00.123456Z"),
                Instant.parse("2026-06-01T12:00:00.123456Z").minus(THIRTY_DAYS));
    }

    @Test
    void renameRefusedByThePredicateIsACooldownWithAuthoritativeNextChangeAt() {
        Instant changedAt = NOW.minus(Duration.ofDays(10));
        currentUser(user("bob", changedAt));
        when(repo.renameUsername(any(), anyString(), any(), any())).thenReturn(0);
        when(repo.findById(ID)).thenReturn(Optional.of(user("bob", changedAt)));

        ErrorResponseException e = problem(catchThrowable(() -> service.setUsername(jwt, "rob")));

        assertThat(e.getStatusCode().value()).isEqualTo(409);
        assertThat(e.getBody().getProperties()).containsEntry("code", "username_change_cooldown")
                .containsEntry("nextChangeAt", changedAt.plus(THIRTY_DAYS).toString());
        assertThat(e.getHeaders().getFirst("Retry-After")).isNull();
    }

    @Test
    void zeroRowsBecauseTheSameNameWasJustSetByTheSameUserIs200() {
        currentUser(user("bob", null));
        when(repo.renameUsername(any(), anyString(), any(), any())).thenReturn(0);
        when(repo.findById(ID)).thenReturn(Optional.of(user("rob", NOW)));

        assertThat(service.setUsername(jwt, "rob").getUsername()).isEqualTo("rob");
    }

    @Test
    void concurrentFirstClaimOfADifferentNameBySameUserIsRetriedAsARename() {
        currentUser(user(null, null));
        when(repo.claimUsername(ID, "rob")).thenReturn(0);
        when(repo.renameUsername(any(), eq("rob"), any(), any())).thenReturn(1);
        when(repo.findById(ID)).thenReturn(Optional.of(user("bob", null)), Optional.of(user("rob", NOW)));

        assertThat(service.setUsername(jwt, "rob").getUsername()).isEqualTo("rob");
        verify(repo).renameUsername(eq(ID), eq("rob"), any(), any());
    }

    @Test
    void repeatedUnexplainedZeroRowsIsStateChangedNotSuccess() {
        currentUser(user("bob", null));
        when(repo.renameUsername(any(), anyString(), any(), any())).thenReturn(0);
        when(repo.findById(ID)).thenReturn(Optional.of(user("bob", null)));

        Throwable t = catchThrowable(() -> service.setUsername(jwt, "rob"));

        assertThat(code(t)).isEqualTo("username_state_changed");
        verify(repo, org.mockito.Mockito.times(2)).renameUsername(any(), anyString(), any(), any());
    }

    // ---- uniqueness race and SQLState narrowness

    @Test
    void uniqueViolationOnTheUsernameIndexIsUnavailableOnClaimAndRename() {
        currentUser(user(null, null));
        when(repo.claimUsername(ID, "bob")).thenThrow(uniqueViolation("users_username_key"));
        assertThat(code(catchThrowable(() -> service.setUsername(jwt, "bob")))).isEqualTo("username_unavailable");

        currentUser(user("old.name", null));
        when(repo.renameUsername(any(), eq("bob"), any(), any())).thenThrow(uniqueViolation("users_username_key"));
        assertThat(code(catchThrowable(() -> service.setUsername(jwt, "bob")))).isEqualTo("username_unavailable");
    }

    @Test
    void otherIntegrityErrorsAreNotTurnedIntoUsernameUnavailable() {
        currentUser(user(null, null));
        DataIntegrityViolationException otherUnique = uniqueViolation("users_pkey");
        DataIntegrityViolationException check = new DataIntegrityViolationException("x",
                new SQLException("violates check constraint \"users_username_format_check\"", "23514"));
        DataIntegrityViolationException noState = new DataIntegrityViolationException("users_username_key");

        for (DataIntegrityViolationException e : List.of(otherUnique, check, noState)) {
            org.mockito.Mockito.doThrow(e).when(repo).claimUsername(ID, "bob");
            assertThat(catchThrowable(() -> service.setUsername(jwt, "bob"))).isSameAs(e);
        }
    }

    @Test
    void uniqueViolationDetectionIsCycleSafeAndBounded() {
        SQLException a = new SQLException("a", "23505");
        SQLException b = new SQLException("b", "23505");
        a.initCause(b);
        b.setNextException(a);
        assertThat(UsernameService.isUsernameUniqueViolation(new RuntimeException(a))).isFalse();
    }

    private static DataIntegrityViolationException uniqueViolation(String constraint) {
        return new DataIntegrityViolationException("could not execute statement",
                new SQLException("ERROR: duplicate key value violates unique constraint \"" + constraint + "\"", "23505"));
    }

    // ---- no leaks

    @Test
    void requestAndExceptionDiagnosticsNeverContainTheUsername() {
        assertThat(new UsernameRequest("secret.handle").toString()).doesNotContain("secret");
        assertThat(new Username("secret.handle").toString()).doesNotContain("secret");
        currentUser(user(null, null));
        verifyNoMoreInteractions(repo);
    }
}
