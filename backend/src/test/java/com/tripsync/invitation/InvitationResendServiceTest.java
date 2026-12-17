package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.tripsync.trip.TripOwnership;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.mockito.InOrder;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;
import tools.jackson.databind.json.JsonMapper;

/** The rules of resend and their ORDER, without a database (the SQL is exercised against PostgreSQL elsewhere). */
class InvitationResendServiceTest {

    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final UUID OWNER = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID INV = UUID.fromString("44444444-4444-4444-4444-444444444444");
    private static final String EMAIL = "secret.invitee@example.com";

    private final InvitationRepository repo = mock(InvitationRepository.class);
    private final TripOwnership trips = mock(TripOwnership.class);
    private final InvitationNotifier notifier = mock(InvitationNotifier.class);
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
    private final InvitationEmailQueue queue = mock(InvitationEmailQueue.class);
    private InvitationService service;
    private Jwt jwt;
    private final Instant created = Instant.parse("2030-01-01T00:00:00Z");
    private final Instant expires = created.plusSeconds(7 * 86400);

    @BeforeEach
    void setUp() {
        service = new InvitationService(repo, trips, tx, notifier, new JsonMapper(),
                mock(com.tripsync.user.UsernameThrottle.class),
                mock(com.tripsync.trip.TripChanges.class), queue);
        jwt = Jwt.withTokenValue("t").header("alg", "none").subject(OWNER.toString()).build();
        when(repo.find(TRIP, INV)).thenReturn(Optional.of(invitation(InvitationStatus.PENDING, InvitationStatus.PENDING)));
        when(repo.resendCooldownRemainingSeconds(TRIP, INV)).thenReturn(Optional.of(0L));
        when(repo.countSentLastHour(TRIP)).thenReturn(5);
        when(repo.recordResend(TRIP, INV)).thenReturn(1);
    }

    private Invitation invitation(InvitationStatus effective, InvitationStatus stored) {
        return new Invitation(INV, TRIP, EMAIL, null, null, effective, stored, created, created, expires);
    }

    private static ErrorResponseException problem(Throwable t, HttpStatus status, String code) {
        assertThat(t).isInstanceOf(ErrorResponseException.class);
        ErrorResponseException e = (ErrorResponseException) t;
        assertThat(e.getStatusCode()).isEqualTo(status);
        if (code != null) {
            assertThat(e.getBody().getProperties()).containsEntry("code", code);
        }
        assertThat(String.valueOf(e.getBody().getDetail())).doesNotContain(EMAIL);
        return e;
    }

    private void assertRejectedWithoutWrites() {
        verify(repo, never()).recordResend(any(), any());
        verify(repo, never()).expireDue(any());
        verify(repo, never()).insertPending(any(), anyString(), any());
        verifyNoInteractions(notifier);
    }

    // ---- success

    @Test
    void anAcceptedResendRecordsTheSendNotifiesOnceAfterTheCommitWithIdsOnlyAndReturnsTheRowWithTheSameExpiry() {
        doAnswer(i -> {
            events.add("notify");
            return null;
        }).when(notifier).onInvitationResent(any());

        Invitation resent = service.resend(jwt, TRIP, INV);

        assertThat(resent.expiresAt()).isEqualTo(expires); // never extended
        verify(repo).recordResend(TRIP, INV);
        assertThat(events).containsExactly("begin", "commit", "notify");
        verify(notifier).onInvitationResent(new InvitationNotification(INV, TRIP));
        verify(notifier, never()).onInvitationCreated(any());
        verifyNoMoreInteractions(notifier);
    }

    @Test
    void aUserBoundInvitationCanBeResentAndTheEmailIsQueuedInTheSameTransaction() {
        Invitation userBound = new Invitation(INV, TRIP, null, UUID.randomUUID(), "bea", InvitationStatus.PENDING,
                InvitationStatus.PENDING, created, created, expires);
        when(repo.find(TRIP, INV)).thenReturn(Optional.of(userBound));
        doAnswer(i -> {
            events.add("enqueue");
            return null;
        }).when(queue).enqueue(INV);

        service.resend(jwt, TRIP, INV);

        verify(repo).recordResend(TRIP, INV);
        assertThat(events).containsExactly("begin", "enqueue", "commit");
        verify(notifier).onInvitationResent(new InvitationNotification(INV, TRIP));
    }

    @Test
    void aRejectedResendQueuesNothing() {
        when(repo.resendCooldownRemainingSeconds(TRIP, INV)).thenReturn(Optional.of(30L));

        org.assertj.core.api.Assertions.catchThrowable(() -> service.resend(jwt, TRIP, INV));

        verify(queue, never()).enqueue(any());
    }

    @Test
    void lockOrderIsOwnerCheckThenTripLockThenInvitationThenChecksThenWrite() {
        service.resend(jwt, TRIP, INV);

        InOrder order = inOrder(trips, repo);
        order.verify(trips).requireOwner(OWNER, TRIP);
        order.verify(trips).lockAsOwner(OWNER, TRIP);
        order.verify(repo).find(TRIP, INV);
        order.verify(repo).resendCooldownRemainingSeconds(TRIP, INV);
        order.verify(repo).countSentLastHour(TRIP);
        order.verify(repo).recordResend(TRIP, INV);
    }

    @Test
    void theInvitationIsLoadedByTripAndIdOnlyAndTheExpiryIsNeverWritten() {
        service.resend(jwt, TRIP, INV);

        verify(repo, never()).expireDue(any());
        verify(repo, org.mockito.Mockito.times(2)).find(TRIP, INV); // before the write and to return the new state
        // the only write is recordResend(trip, id): it has no expiry argument by construction
        assertThat(InvitationRepository.class.getDeclaredMethods()).filteredOn(m -> m.getName().equals("recordResend"))
                .singleElement().satisfies(m -> assertThat(m.getParameterTypes()).containsExactly(UUID.class, UUID.class));
    }

    // ---- authorization

    @Test
    void aNonMemberOrMissingTripIs404AndAMemberIs403BeforeAnyLockOrTransaction() {
        // stand-ins for the trip feature's (package-private) 404 and 403 exceptions
        doThrow(new ErrorResponseException(HttpStatus.NOT_FOUND)).when(trips).requireOwner(OWNER, TRIP);
        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).satisfies(t -> problem(t, HttpStatus.NOT_FOUND, null));
        doThrow(new ErrorResponseException(HttpStatus.FORBIDDEN)).when(trips).requireOwner(OWNER, TRIP);
        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).satisfies(t -> problem(t, HttpStatus.FORBIDDEN, null));

        assertThat(events).isEmpty(); // no transaction began
        verify(trips, never()).lockAsOwner(any(), any());
        verifyNoInteractions(repo, notifier);
    }

    @Test
    void theOwnerIsRecheckedUnderTheLockAndALostRoleRollsBackWithoutNotifying() {
        doThrow(new ErrorResponseException(HttpStatus.FORBIDDEN)).when(trips).lockAsOwner(OWNER, TRIP);

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).satisfies(t -> problem(t, HttpStatus.FORBIDDEN, null));

        assertThat(events).containsExactly("begin", "rollback");
        verifyNoInteractions(repo, notifier);
    }

    @Test
    void anInvitationOfAnotherTripOrAMissingOneIsTheSame404() {
        when(repo.find(TRIP, INV)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).isInstanceOf(InvitationNotFoundException.class)
                .satisfies(t -> problem(t, HttpStatus.NOT_FOUND, null));
        assertThat(events).containsExactly("begin", "rollback");
        assertRejectedWithoutWrites();
    }

    // ---- states

    @ParameterizedTest
    @EnumSource(value = InvitationStatus.class, names = {"REVOKED", "ACCEPTED", "DECLINED", "EXPIRED"})
    void terminalStatesAre409InvitationNotPendingAndWriteNothing(InvitationStatus status) {
        when(repo.find(TRIP, INV)).thenReturn(Optional.of(invitation(status, status)));

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV))
                .satisfies(t -> problem(t, HttpStatus.CONFLICT, "invitation_not_pending"));

        assertThat(events).containsExactly("begin", "rollback");
        verify(repo, never()).resendCooldownRemainingSeconds(any(), any());
        assertRejectedWithoutWrites();
    }

    @Test
    void aStoredPendingInvitationPastItsExpiryIsEffectivelyExpiredAndRejectedWithoutTheLazyFlip() {
        when(repo.find(TRIP, INV)).thenReturn(Optional.of(invitation(InvitationStatus.EXPIRED, InvitationStatus.PENDING)));

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV))
                .satisfies(t -> problem(t, HttpStatus.CONFLICT, "invitation_not_pending"));

        assertRejectedWithoutWrites(); // in particular no expireDue
    }

    @Test
    void ifTheInvitationExpiredBetweenTheCheckAndTheWriteItIs409NotPendingAndNotNotified() {
        when(repo.recordResend(TRIP, INV)).thenReturn(0);

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV))
                .satisfies(t -> problem(t, HttpStatus.CONFLICT, "invitation_not_pending"));

        assertThat(events).containsExactly("begin", "rollback");
        verifyNoInteractions(notifier);
    }

    // ---- cooldown

    @Test
    void whileTheCooldownRunsItIs429WithRetryAfterFromTheDatabaseValueAndNothingIsWritten() {
        when(repo.resendCooldownRemainingSeconds(TRIP, INV)).thenReturn(Optional.of(41L)); // 19 s since the last send, 41 s left

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).satisfies(t -> {
            ErrorResponseException e = problem(t, HttpStatus.TOO_MANY_REQUESTS, "resend_cooldown");
            assertThat(e.getHeaders().getFirst("Retry-After")).isEqualTo("41");
        });

        verify(repo, never()).countSentLastHour(any());
        assertRejectedWithoutWrites();
    }

    @Test
    void theCooldownBoundaryOneSecondLeftIsRefusedWithRetryAfterOneAndZeroLeftIsAllowed() {
        when(repo.resendCooldownRemainingSeconds(TRIP, INV)).thenReturn(Optional.of(1L));
        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).satisfies(t ->
                assertThat(problem(t, HttpStatus.TOO_MANY_REQUESTS, "resend_cooldown").getHeaders().getFirst("Retry-After"))
                        .isEqualTo("1"));

        when(repo.resendCooldownRemainingSeconds(TRIP, INV)).thenReturn(Optional.of(0L)); // exactly 60 s since the last send
        assertThatCode(() -> service.resend(jwt, TRIP, INV)).doesNotThrowAnyException();
    }

    @Test
    void retryAfterIsNeverBelowOneSecondEvenForAnOutOfRangeValue() {
        assertThat(InvitationLimitException.resendCooldown(0).getHeaders().getFirst("Retry-After")).isEqualTo("1");
        assertThat(InvitationLimitException.resendCooldown(-5).getHeaders().getFirst("Retry-After")).isEqualTo("1");
        assertThat(InvitationLimitException.hourlyLimit(0).getHeaders().getFirst("Retry-After")).isEqualTo("1");
        assertThat(InvitationLimitException.hourlyLimit(1234).getHeaders().getFirst("Retry-After")).isEqualTo("1234");
        assertThat(InvitationLimitException.pendingLimit().getHeaders().containsHeader("Retry-After")).isFalse();
    }

    // ---- hourly limit

    @Test
    void twentyNineSendsInTheHourAllowTheResendAndThirtyRefuseIt() {
        when(repo.countSentLastHour(TRIP)).thenReturn(29);
        assertThatCode(() -> service.resend(jwt, TRIP, INV)).doesNotThrowAnyException();

        when(repo.countSentLastHour(TRIP)).thenReturn(30);
        when(repo.secondsUntilSendSlotFrees(TRIP, 0)).thenReturn(95L);
        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).satisfies(t -> {
            ErrorResponseException e = problem(t, HttpStatus.TOO_MANY_REQUESTS, "hourly_limit_reached");
            assertThat(e.getHeaders().getFirst("Retry-After")).isEqualTo("95");
        });
        verify(repo).recordResend(TRIP, INV); // only the first (accepted) call wrote
    }

    @Test
    void retryAfterOfTheHourlyLimitUsesTheSameSkipAsCreate() {
        when(repo.countSentLastHour(TRIP)).thenReturn(32);
        when(repo.secondsUntilSendSlotFrees(TRIP, 2)).thenReturn(600L);

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).satisfies(t ->
                assertThat(problem(t, HttpStatus.TOO_MANY_REQUESTS, "hourly_limit_reached").getHeaders()
                        .getFirst("Retry-After")).isEqualTo("600"));
        verify(repo).secondsUntilSendSlotFrees(eq(TRIP), eq(2));
        assertRejectedWithoutWrites();
    }

    @Test
    void aZeroSecondsHourlyRetryValueIsRaisedToOne() {
        when(repo.countSentLastHour(TRIP)).thenReturn(30);
        when(repo.secondsUntilSendSlotFrees(eq(TRIP), anyInt())).thenReturn(0L);

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).satisfies(t ->
                assertThat(((ErrorResponseException) t).getHeaders().getFirst("Retry-After")).isEqualTo("1"));
    }

    // ---- notifier

    @Test
    void aNotifierFailureIsSwallowedAndTheResendStillSucceeds() {
        doThrow(new IllegalStateException("boom " + EMAIL)).when(notifier).onInvitationResent(any());

        Invitation resent = service.resend(jwt, TRIP, INV);

        assertThat(resent.id()).isEqualTo(INV);
        assertThat(events).containsExactly("begin", "commit");
    }

    @Test
    void aRollbackNeverNotifies() {
        doThrow(new IllegalStateException("db down")).when(repo).recordResend(TRIP, INV);

        assertThatThrownBy(() -> service.resend(jwt, TRIP, INV)).isInstanceOf(IllegalStateException.class);

        assertThat(events).containsExactly("begin", "rollback");
        verifyNoInteractions(notifier);
    }

    @Test
    void theDefaultNotifierHookDoesNothingSoOldImplementationsKeepWorking() {
        InvitationNotifier old = n -> {
        };
        assertThatCode(() -> old.onInvitationResent(new InvitationNotification(INV, TRIP))).doesNotThrowAnyException();
    }
}
