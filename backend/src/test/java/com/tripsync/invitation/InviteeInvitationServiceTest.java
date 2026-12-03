package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.tripsync.auth.EmailVerification;
import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.EmailVerificationException.Reason;
import com.tripsync.auth.VerifiedEmail;
import com.tripsync.trip.TripJoiner;
import com.tripsync.trip.TripJoiner.JoinResult;
import com.tripsync.trip.TripRole;
import com.tripsync.user.UserProvisioner;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.api.AfterEach;
import org.mockito.InOrder;
import org.slf4j.LoggerFactory;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;

/** The accept/decline decision table, the order of work and the verification rules, without a database. */
class InviteeInvitationServiceTest {

    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final UUID INV = UUID.fromString("44444444-4444-4444-4444-444444444444");
    private static final UUID ME = UUID.fromString("55555555-5555-5555-5555-555555555555");
    private static final UUID OTHER = UUID.fromString("66666666-6666-6666-6666-666666666666");
    private static final String EMAIL = "bob@example.com";

    private final EmailVerification verification = mock(EmailVerification.class);
    private final UserProvisioner provisioner = mock(UserProvisioner.class);
    private final InvitationRepository repo = mock(InvitationRepository.class);
    private final TripJoiner trips = mock(TripJoiner.class);
    private final List<String> events = new ArrayList<>();
    private final TransactionTemplate tx = new TransactionTemplate(new PlatformTransactionManager() {
        @Override
        public TransactionStatus getTransaction(TransactionDefinition definition) {
            events.add("begin");
            return new SimpleTransactionStatus();
        }

        @Override
        public void commit(TransactionStatus status) {
            events.add("commit");
        }

        @Override
        public void rollback(TransactionStatus status) {
            events.add("rollback");
        }
    });
    private InviteeInvitationService service;
    private Jwt jwt;
    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private final ch.qos.logback.classic.Logger serviceLogger =
            (ch.qos.logback.classic.Logger) LoggerFactory.getLogger(InviteeInvitationService.class);

    @AfterEach
    void detachLogAppender() {
        serviceLogger.detachAppender(logs);
    }

    @BeforeEach
    void setUp() {
        service = new InviteeInvitationService(verification, provisioner, repo, trips, tx,
                mock(com.tripsync.trip.TripChanges.class));
        jwt = Jwt.withTokenValue("raw-token").header("alg", "none").subject(ME.toString())
                .claim("email", "claim-" + EMAIL).build();
        logs.start();
        serviceLogger.addAppender(logs);
        when(verification.verify("raw-token", ME)).thenReturn(new VerifiedEmail(ME, EMAIL));
        when(repo.findTripId(INV, EMAIL, ME)).thenReturn(Optional.of(TRIP));
        when(trips.lockTrip(TRIP)).thenReturn(true);
        when(trips.addMemberIfRoom(TRIP, ME)).thenReturn(JoinResult.ADDED);
        when(repo.markAccepted(INV, TRIP, EMAIL, ME)).thenReturn(1);
        when(repo.markDeclined(INV, TRIP, EMAIL, ME)).thenReturn(1);
    }

    private void locked(InvitationStatus stored, boolean expired, UUID acceptedBy) {
        when(repo.lockFor(INV, TRIP, EMAIL, ME)).thenReturn(Optional.of(new LockedInvitation(INV, TRIP, stored, expired, acceptedBy)));
    }

    private static ErrorResponseException problem(Throwable t, HttpStatus status, String code) {
        assertThat(t).isInstanceOf(ErrorResponseException.class);
        ErrorResponseException e = (ErrorResponseException) t;
        assertThat(e.getStatusCode()).isEqualTo(status);
        if (code != null) {
            assertThat(e.getBody().getProperties()).containsEntry("code", code);
        }
        return e;
    }

    private void assertAcceptFails(HttpStatus status, String code) {
        assertThatThrownBy(() -> service.accept(jwt, INV)).satisfies(t -> problem(t, status, code));
        verify(trips, never()).addMemberIfRoom(any(), any());
        verify(repo, never()).markAccepted(any(), any(), any(), any());
        verify(repo, never()).revokeOtherPendingFor(any(), any(), any());
        assertThat(events).containsExactly("begin", "rollback");
    }

    private void assertDeclineFails(HttpStatus status, String code) {
        assertThatThrownBy(() -> service.decline(jwt, INV)).satisfies(t -> problem(t, status, code));
        verify(repo, never()).markDeclined(any(), any(), any(), any());
        assertThat(events).containsExactly("begin", "rollback");
    }

    // ---- accept: decision table

    @Test
    void acceptingAPendingInvitationJoinsAndMarksItAcceptedInTheDocumentedOrder() {
        locked(InvitationStatus.PENDING, false, null);

        AcceptInvitationResponse result = service.accept(jwt, INV);

        assertThat(result).isEqualTo(new AcceptInvitationResponse(TRIP, "MEMBER"));
        InOrder order = inOrder(verification, provisioner, repo, trips);
        order.verify(verification).verify("raw-token", ME);
        order.verify(provisioner).ensureProvisioned(jwt);
        order.verify(repo).findTripId(INV, EMAIL, ME);
        order.verify(trips).lockTrip(TRIP);
        order.verify(repo).lockFor(INV, TRIP, EMAIL, ME);
        order.verify(trips).addMemberIfRoom(TRIP, ME);
        order.verify(repo).markAccepted(INV, TRIP, EMAIL, ME);
        order.verify(repo).revokeOtherPendingFor(TRIP, EMAIL, ME);
        assertThat(events).containsExactly("begin", "commit");
    }

    @Test
    void pendingButExpiredIs410ExpiredWithoutAnyWrite() {
        locked(InvitationStatus.PENDING, true, null);
        assertAcceptFails(HttpStatus.GONE, "invitation_expired");
    }

    @Test
    void storedExpiredIs410Expired() {
        locked(InvitationStatus.EXPIRED, true, null);
        assertAcceptFails(HttpStatus.GONE, "invitation_expired");
    }

    @Test
    void revokedIs410Revoked() {
        locked(InvitationStatus.REVOKED, false, null);
        assertAcceptFails(HttpStatus.GONE, "invitation_revoked");
    }

    @Test
    void declinedIs410Declined() {
        locked(InvitationStatus.DECLINED, false, null);
        assertAcceptFails(HttpStatus.GONE, "invitation_declined");
    }

    @Test
    void acceptedByTheCallerWhoStillIsAMemberIsAnIdempotent200WithoutWrites() {
        locked(InvitationStatus.ACCEPTED, false, ME);
        when(trips.roleOf(TRIP, ME)).thenReturn(Optional.of(TripRole.MEMBER));

        assertThat(service.accept(jwt, INV)).isEqualTo(new AcceptInvitationResponse(TRIP, "MEMBER"));
        verify(trips, never()).addMemberIfRoom(any(), any());
        verify(repo, never()).markAccepted(any(), any(), any(), any());
        verify(repo, never()).revokeOtherPendingFor(any(), any(), any());
        assertThat(events).containsExactly("begin", "commit");
    }

    @Test
    void idempotentAcceptReportsTheRealRole() {
        locked(InvitationStatus.ACCEPTED, false, ME);
        when(trips.roleOf(TRIP, ME)).thenReturn(Optional.of(TripRole.OWNER));

        assertThat(service.accept(jwt, INV).role()).isEqualTo("OWNER");
    }

    @Test
    void acceptedByTheCallerWhoIsNoLongerAMemberIs410AlreadyUsedAndTheMembershipIsNotRecreated() {
        locked(InvitationStatus.ACCEPTED, false, ME);
        when(trips.roleOf(TRIP, ME)).thenReturn(Optional.empty());
        assertAcceptFails(HttpStatus.GONE, "invitation_already_used");
    }

    @Test
    void acceptedByAnotherAccountIs410AlreadyUsed() {
        locked(InvitationStatus.ACCEPTED, false, OTHER);
        assertAcceptFails(HttpStatus.GONE, "invitation_already_used");
        verify(trips, never()).roleOf(any(), any());
    }

    @Test
    void aFullTripIs409TripFullAndTheInvitationIsNotTouched() {
        locked(InvitationStatus.PENDING, false, null);
        when(trips.addMemberIfRoom(TRIP, ME)).thenReturn(JoinResult.FULL);

        assertAcceptFails409TripFull();
    }

    private void assertAcceptFails409TripFull() {
        assertThatThrownBy(() -> service.accept(jwt, INV)).satisfies(t -> problem(t, HttpStatus.CONFLICT, "trip_full"));
        verify(repo, never()).markAccepted(any(), any(), any(), any());
        verify(repo, never()).revokeOtherPendingFor(any(), any(), any());
        assertThat(events).containsExactly("begin", "rollback");
    }

    @Test
    void anExistingMemberConsumesThePendingInvitationAndGetsTheirRealRoleWithoutASecondMemberRow() {
        locked(InvitationStatus.PENDING, false, null);
        when(trips.addMemberIfRoom(TRIP, ME)).thenReturn(JoinResult.ALREADY_MEMBER);
        when(trips.roleOf(TRIP, ME)).thenReturn(Optional.of(TripRole.OWNER));

        assertThat(service.accept(jwt, INV)).isEqualTo(new AcceptInvitationResponse(TRIP, "OWNER"));
        verify(repo).markAccepted(INV, TRIP, EMAIL, ME);
        assertThat(events).containsExactly("begin", "commit");
    }

    @Test
    void ifTheFinalUpdateMatchesNothingTheWholeTransactionRollsBackWith409StateChanged() {
        locked(InvitationStatus.PENDING, false, null);
        when(repo.markAccepted(INV, TRIP, EMAIL, ME)).thenReturn(0);

        assertThatThrownBy(() -> service.accept(jwt, INV))
                .satisfies(t -> problem(t, HttpStatus.CONFLICT, "invitation_state_changed"));
        assertThat(events).containsExactly("begin", "rollback");
    }

    @Test
    void concurrencyOutcomesBecomeAGeneric409() {
        locked(InvitationStatus.PENDING, false, null);
        for (RuntimeException failure : List.of(
                new DataIntegrityViolationException("secret SQL " + EMAIL, new java.sql.SQLException("x", "23505")),
                new DataIntegrityViolationException("secret SQL " + EMAIL, new java.sql.SQLException("x", "23503")),
                new org.springframework.dao.CannotSerializeTransactionException("secret",
                        new java.sql.SQLException("x", "40001")),
                new org.springframework.dao.DeadlockLoserDataAccessException("secret",
                        new java.sql.SQLException("x", "40P01")),
                new CannotAcquireLockException("secret", new java.sql.SQLException("x", "55P03")),
                new CannotAcquireLockException("secret"))) {
            doThrow(failure).when(trips).addMemberIfRoom(TRIP, ME);
            assertThatThrownBy(() -> service.accept(jwt, INV)).satisfies(t -> {
                ErrorResponseException e = problem(t, HttpStatus.CONFLICT, "invitation_state_changed");
                assertThat(e.getBody().getDetail()).doesNotContain("secret").doesNotContain(EMAIL);
            });
        }
    }

    @Test
    void integrityViolationsThatAreBugsPropagateAs500WithAnErrorLogOfClassAndSqlStateOnly() {
        locked(InvitationStatus.PENDING, false, null);
        for (DataIntegrityViolationException failure : List.of(
                new DataIntegrityViolationException("secret SQL " + EMAIL, new java.sql.SQLException("x " + EMAIL, "23514")),
                new DataIntegrityViolationException("secret SQL " + EMAIL, new java.sql.SQLException("x " + EMAIL, "23502")),
                new DataIntegrityViolationException("secret SQL " + EMAIL))) {
            logs.list.clear();
            doThrow(failure).when(trips).addMemberIfRoom(TRIP, ME);

            assertThatThrownBy(() -> service.accept(jwt, INV)).isSameAs(failure);

            assertThat(logs.list).hasSize(1);
            ILoggingEvent event = logs.list.get(0);
            assertThat(event.getLevel()).isEqualTo(Level.ERROR);
            assertThat(event.getThrowableProxy()).isNull();
            assertThat(event.getFormattedMessage()).contains("DataIntegrityViolationException")
                    .doesNotContain(EMAIL).doesNotContain("secret");
        }
    }

    @Test
    void theWarnForAMappedDbFailureHasClassAndSqlStateButNeverTheMessageSqlOrEmail() {
        locked(InvitationStatus.PENDING, false, null);
        String leakySql = "INSERT INTO trip_members (user_id) VALUES ('" + EMAIL + "') duplicate key value";
        java.sql.SQLException driver = new java.sql.SQLException("ERROR: " + leakySql + " Detail: " + EMAIL, "23505");
        doThrow(new DataIntegrityViolationException("PreparedStatementCallback; SQL [" + leakySql + "]", driver))
                .when(trips).addMemberIfRoom(TRIP, ME);

        assertThatThrownBy(() -> service.accept(jwt, INV))
                .satisfies(t -> problem(t, HttpStatus.CONFLICT, "invitation_state_changed"));

        List<ILoggingEvent> warns = logs.list.stream().filter(e -> e.getLevel() == Level.WARN).toList();
        assertThat(warns).hasSize(1);
        ILoggingEvent event = warns.get(0);
        String everything = event.getFormattedMessage() + event.getMessage() + event.getThrowableProxy()
                + java.util.Arrays.toString(event.getArgumentArray());
        assertThat(event.getThrowableProxy()).isNull();
        assertThat(everything).contains("DataIntegrityViolationException").contains("23505")
                .doesNotContain(EMAIL).doesNotContain("INSERT").doesNotContain("trip_members").doesNotContain("duplicate")
                .doesNotContain("PreparedStatementCallback").doesNotContain(INV.toString()).doesNotContain(TRIP.toString())
                .doesNotContain(ME.toString());
        assertThat(logs.list).allSatisfy(e -> assertThat(e.getFormattedMessage()).doesNotContain(EMAIL));
    }

    @Test
    void aConcurrencyFailureOnDeclineIsAlsoLoggedAsOneSafeWarn() {
        locked(InvitationStatus.PENDING, false, null);
        doThrow(new CannotAcquireLockException("secret " + EMAIL, new java.sql.SQLException("x " + EMAIL, "55P03")))
                .when(repo).markDeclined(INV, TRIP, EMAIL, ME);

        assertThatThrownBy(() -> service.decline(jwt, INV))
                .satisfies(t -> problem(t, HttpStatus.CONFLICT, "invitation_state_changed"));

        assertThat(logs.list).hasSize(1);
        assertThat(logs.list.get(0).getLevel()).isEqualTo(Level.WARN);
        assertThat(logs.list.get(0).getFormattedMessage()).contains("CannotAcquireLockException").contains("55P03")
                .doesNotContain(EMAIL).doesNotContain("secret");
    }

    @Test
    void ordinaryOutcomesAndZeroRowUpdatesLogNothing() {
        locked(InvitationStatus.PENDING, false, null);
        service.accept(jwt, INV);
        when(repo.markAccepted(INV, TRIP, EMAIL, ME)).thenReturn(0);
        assertThatThrownBy(() -> service.accept(jwt, INV)).isInstanceOf(ErrorResponseException.class);

        assertThat(logs.list).isEmpty();
    }

    @Test
    void theMarkUpdatesAreScopedByTripAndTheVerifiedEmail() {
        locked(InvitationStatus.PENDING, false, null);

        service.accept(jwt, INV);
        service.decline(jwt, INV);

        verify(repo).markAccepted(INV, TRIP, EMAIL, ME);
        verify(repo).markDeclined(INV, TRIP, EMAIL, ME);
    }

    // ---- not found: identical for every way of "not yours"

    @Test
    void unknownOrForeignInvitationIs404AndNothingIsLocked() {
        when(repo.findTripId(INV, EMAIL, ME)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.accept(jwt, INV)).satisfies(t -> problem(t, HttpStatus.NOT_FOUND, null));
        verify(trips, never()).lockTrip(any());
        assertThat(events).containsExactly("begin", "rollback");
    }

    @Test
    void aTripDeletedBeforeTheLockOrAnInvitationGoneUnderTheLockIsTheSame404() {
        when(trips.lockTrip(TRIP)).thenReturn(false);
        ErrorResponseException tripGone = (ErrorResponseException) catchThrowable(() -> service.accept(jwt, INV));

        when(trips.lockTrip(TRIP)).thenReturn(true);
        when(repo.lockFor(INV, TRIP, EMAIL, ME)).thenReturn(Optional.empty());
        ErrorResponseException rowGone = (ErrorResponseException) catchThrowable(() -> service.accept(jwt, INV));

        when(repo.findTripId(INV, EMAIL, ME)).thenReturn(Optional.empty());
        ErrorResponseException unknown = (ErrorResponseException) catchThrowable(() -> service.decline(jwt, INV));

        for (ErrorResponseException e : List.of(tripGone, rowGone, unknown)) {
            assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(e.getBody().getDetail()).isEqualTo("Invitation not found.");
            assertThat(e.getBody().getTitle()).isEqualTo("Not Found");
            assertThat(e.getBody().getProperties()).isNull();
        }
    }

    private static Throwable catchThrowable(Runnable r) {
        try {
            r.run();
        } catch (Throwable t) {
            return t;
        }
        throw new AssertionError("expected an exception");
    }

    // ---- decline: decision table

    @Test
    void decliningAPendingInvitationMarksItDeclinedAndNeverTouchesMembersOrProvisioning() {
        locked(InvitationStatus.PENDING, false, null);

        service.decline(jwt, INV);

        verify(repo).markDeclined(INV, TRIP, EMAIL, ME);
        verifyNoInteractions(provisioner);
        verify(trips, never()).addMemberIfRoom(any(), any());
        verify(trips, never()).roleOf(any(), any());
        InOrder order = inOrder(repo, trips);
        order.verify(repo).findTripId(INV, EMAIL, ME);
        order.verify(trips).lockTrip(TRIP);
        order.verify(repo).lockFor(INV, TRIP, EMAIL, ME);
        order.verify(repo).markDeclined(INV, TRIP, EMAIL, ME);
        assertThat(events).containsExactly("begin", "commit");
    }

    @Test
    void decliningAgainIsIdempotent() {
        locked(InvitationStatus.DECLINED, false, null);

        service.decline(jwt, INV);

        verify(repo, never()).markDeclined(any(), any(), any(), any());
        assertThat(events).containsExactly("begin", "commit");
    }

    @Test
    void declineOfExpiredRevokedAcceptedIs410() {
        locked(InvitationStatus.PENDING, true, null);
        assertDeclineFails(HttpStatus.GONE, "invitation_expired");
        events.clear();

        locked(InvitationStatus.EXPIRED, true, null);
        assertDeclineFails(HttpStatus.GONE, "invitation_expired");
        events.clear();

        locked(InvitationStatus.REVOKED, false, null);
        assertDeclineFails(HttpStatus.GONE, "invitation_revoked");
        events.clear();

        locked(InvitationStatus.ACCEPTED, false, ME);
        assertDeclineFails(HttpStatus.GONE, "invitation_already_used");
    }

    @Test
    void declineThatMatchesNothingRollsBackWith409StateChanged() {
        locked(InvitationStatus.PENDING, false, null);
        when(repo.markDeclined(INV, TRIP, EMAIL, ME)).thenReturn(0);

        assertThatThrownBy(() -> service.decline(jwt, INV))
                .satisfies(t -> problem(t, HttpStatus.CONFLICT, "invitation_state_changed"));
        assertThat(events).containsExactly("begin", "rollback");
    }

    // ---- verification: before anything else, never inside a transaction

    @ParameterizedTest
    @EnumSource(Reason.class)
    void aVerificationFailureIsRethrownWithItsStatusBeforeAnyRepositoryTransactionOrProvisioningCall(Reason reason) {
        when(verification.verify("raw-token", ME)).thenThrow(new EmailVerificationException(reason));
        HttpStatus expected = switch (reason) {
            case UNAUTHENTICATED -> HttpStatus.UNAUTHORIZED;
            case NOT_VERIFIED -> HttpStatus.FORBIDDEN;
            case UNAVAILABLE -> HttpStatus.SERVICE_UNAVAILABLE;
            case BAD_RESPONSE -> HttpStatus.BAD_GATEWAY;
        };

        List<Runnable> operations = List.of(() -> service.list(jwt), () -> service.get(jwt, INV),
                () -> service.accept(jwt, INV), () -> service.decline(jwt, INV));
        for (Runnable operation : operations) {
            assertThatThrownBy(operation::run).satisfies(t -> {
                assertThat(t).isInstanceOf(EmailVerificationException.class);
                assertThat(((EmailVerificationException) t).getStatusCode()).isEqualTo(expected);
                assertThat(((EmailVerificationException) t).getBody().getProperties()).isNull();
            });
        }
        verifyNoInteractions(repo, trips, provisioner);
        assertThat(events).isEmpty();
    }

    @Test
    void noTransactionIsActiveOrBegunWhileTheEmailIsBeingVerified() {
        locked(InvitationStatus.PENDING, false, null);
        List<Boolean> activeDuringVerify = new ArrayList<>();
        List<List<String>> eventsDuringVerify = new ArrayList<>();
        doAnswer(i -> {
            activeDuringVerify.add(TransactionSynchronizationManager.isActualTransactionActive());
            eventsDuringVerify.add(List.copyOf(events));
            return new VerifiedEmail(ME, EMAIL);
        }).when(verification).verify("raw-token", ME);

        service.accept(jwt, INV);
        service.decline(jwt, INV);

        assertThat(activeDuringVerify).containsExactly(false, false);
        assertThat(eventsDuringVerify.get(0)).isEmpty();
        assertThat(eventsDuringVerify.get(1)).containsExactly("begin", "commit"); // the previous call's own, finished
    }

    @Test
    void provisioningHappensAfterVerificationAndBeforeTheTransactionAndOnlyForAccept() {
        locked(InvitationStatus.PENDING, false, null);
        doAnswer(i -> {
            events.add("provision");
            return null;
        }).when(provisioner).ensureProvisioned(jwt);

        service.accept(jwt, INV);

        assertThat(events).containsExactly("provision", "begin", "commit");
        events.clear();
        service.list(jwt);
        when(repo.findFor(INV, EMAIL, ME)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.get(jwt, INV)).isInstanceOf(ErrorResponseException.class);
        verify(provisioner, org.mockito.Mockito.times(1)).ensureProvisioned(any());
    }

    @Test
    void aFailedProvisioningStopsTheAcceptBeforeTheTransaction() {
        doThrow(new BadCredentialsException("x")).when(provisioner).ensureProvisioned(jwt);

        assertThatThrownBy(() -> service.accept(jwt, INV)).isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(repo, trips);
        assertThat(events).isEmpty();
    }

    @Test
    void theEmailUsedIsTheOneSupabaseReportedNotTheJwtClaimAndItIsNormalized() {
        when(verification.verify("raw-token", ME)).thenReturn(new VerifiedEmail(ME, "  Bob@Example.COM "));
        when(repo.findFor(INV, EMAIL, ME)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.get(jwt, INV)).satisfies(t -> problem(t, HttpStatus.NOT_FOUND, null));
        verify(repo).findFor(INV, EMAIL, ME);
        verify(repo, never()).findFor(INV, "claim-" + EMAIL, ME);
    }

    @Test
    void anAnswerForAnotherUserOrWithAnUnusableEmailIsNeverUsed() {
        when(verification.verify("raw-token", ME)).thenReturn(new VerifiedEmail(OTHER, EMAIL));
        assertThatThrownBy(() -> service.list(jwt)).satisfies(t -> assertThat(((EmailVerificationException) t).reason()).isEqualTo(Reason.BAD_RESPONSE));

        when(verification.verify("raw-token", ME)).thenReturn(new VerifiedEmail(ME, "not an email"));
        assertThatThrownBy(() -> service.list(jwt)).satisfies(t -> assertThat(((EmailVerificationException) t).reason()).isEqualTo(Reason.NOT_VERIFIED));
        verifyNoInteractions(repo);
    }

    @Test
    void aTokenWithoutAUuidSubjectIsA401BeforeVerificationIsCalled() {
        Jwt bad = Jwt.withTokenValue("t").header("alg", "none").subject("not-a-uuid").build();

        assertThatThrownBy(() -> service.list(bad)).isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(verification, repo);
    }

    // ---- reads

    @Test
    void listAndGetReadOnlyThroughTheVerifiedEmailWithoutTransactionOrLock() {
        Instant t = Instant.parse("2030-01-01T00:00:00Z");
        InviteeInvitation view = new InviteeInvitation(INV, InvitationStatus.PENDING, t, t.plusSeconds(60), "Trip", "Rome",
                "IT", java.time.LocalDate.of(2030, 5, 1), java.time.LocalDate.of(2030, 5, 2), "Alice");
        when(repo.findPendingFor(EMAIL, ME, InvitationLimits.LIST_LIMIT)).thenReturn(List.of(view));
        when(repo.findFor(INV, EMAIL, ME)).thenReturn(Optional.of(view));

        assertThat(service.list(jwt)).containsExactly(view);
        assertThat(service.get(jwt, INV)).isEqualTo(view);
        assertThat(events).isEmpty();
        verifyNoInteractions(trips, provisioner);
    }

    @Test
    void aRevokedPreviewKeepsOnlyIdStatusAndTimes() {
        Instant t = Instant.parse("2030-01-01T00:00:00Z");
        for (InvitationStatus status : InvitationStatus.values()) {
            InviteeInvitation view = new InviteeInvitation(INV, status, t, t.plusSeconds(60), "Trip", "Rome", "IT",
                    java.time.LocalDate.of(2030, 5, 1), java.time.LocalDate.of(2030, 5, 2), "Alice");
            when(repo.findFor(INV, EMAIL, ME)).thenReturn(Optional.of(view));

            InviteeInvitation result = service.get(jwt, INV);

            if (status == InvitationStatus.REVOKED) {
                assertThat(result).isEqualTo(new InviteeInvitation(INV, status, t, t.plusSeconds(60), null, null, null,
                        null, null, null));
            } else {
                assertThat(result).isEqualTo(view);
            }
        }
    }

    @ParameterizedTest
    @EnumSource(value = InvitationStatus.class)
    void effectiveStatusOfALockedRow(InvitationStatus stored) {
        InvitationStatus expiredEffective = new LockedInvitation(INV, TRIP, stored, true, null).effective();
        assertThat(expiredEffective).isEqualTo(stored == InvitationStatus.PENDING ? InvitationStatus.EXPIRED : stored);
        assertThat(new LockedInvitation(INV, TRIP, stored, false, null).effective()).isEqualTo(stored);
    }
}
