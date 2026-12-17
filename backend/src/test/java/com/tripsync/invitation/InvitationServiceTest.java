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
import static org.mockito.Mockito.when;

import com.tripsync.trip.TripOwnership;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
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

/** The rules and their ORDER, without a database (the SQL itself is exercised against PostgreSQL elsewhere). */
class InvitationServiceTest {

    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");
    private static final UUID OWNER = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final byte[] BODY = "{\"email\":\"  Alice@Example.COM \"}".getBytes(java.nio.charset.StandardCharsets.UTF_8);

    private final InvitationRepository repo = mock(InvitationRepository.class);
    private final TripOwnership trips = mock(TripOwnership.class);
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
    private final InvitationNotifier notifier = mock(InvitationNotifier.class);
    private InvitationService service;
    private Jwt jwt;

    @BeforeEach
    void setUp() {
        service = new InvitationService(repo, trips, tx, notifier, new JsonMapper(),
                mock(com.tripsync.user.UsernameThrottle.class),
                mock(com.tripsync.trip.TripChanges.class), InvitationEmailQueue.NONE);
        jwt = Jwt.withTokenValue("t").header("alg", "none").subject(OWNER.toString()).build();
        when(repo.insertPending(eq(TRIP), anyString(), eq(OWNER))).thenAnswer(i -> Optional.of(invitation(i.getArgument(1))));
        when(trips.memberCount(TRIP)).thenReturn(1);
    }

    private static Invitation invitation(String email) {
        Instant now = Instant.now();
        return new Invitation(UUID.randomUUID(), TRIP, email, null, null, InvitationStatus.PENDING, InvitationStatus.PENDING, now, now,
                now.plusSeconds(7 * 86400));
    }

    private static Invitation stored(InvitationStatus stored, InvitationStatus effective) {
        Instant now = Instant.now();
        return new Invitation(UUID.randomUUID(), TRIP, "x@example.com", null, null, effective, stored, now, now, now.plusSeconds(60));
    }

    private static ErrorResponseException expectProblem(Throwable t, HttpStatus status, String code) {
        assertThat(t).isInstanceOf(ErrorResponseException.class);
        ErrorResponseException e = (ErrorResponseException) t;
        assertThat(e.getStatusCode()).isEqualTo(status);
        if (code != null) {
            assertThat(e.getBody().getProperties()).containsEntry("code", code);
        }
        return e;
    }

    // ---- create: success

    @Test
    void createStoresTheNormalizedEmailWithTheJwtSubjectAsInviterAndNotifiesAfterTheCommit() {
        doAnswer(i -> {
            events.add("notify");
            return null;
        }).when(notifier).onInvitationCreated(any());

        Invitation created = service.create(jwt, TRIP, BODY);

        assertThat(created.inviteeEmail()).isEqualTo("alice@example.com");
        verify(repo).insertPending(TRIP, "alice@example.com", OWNER);
        assertThat(events).containsExactly("begin", "commit", "notify");
        verify(notifier).onInvitationCreated(new InvitationNotification(created.id(), TRIP));
    }

    @Test
    void theNotificationCarriesOnlyIds() {
        assertThat(InvitationNotification.class.getRecordComponents()).extracting(c -> c.getName())
                .containsExactly("invitationId", "tripId");
    }

    @Test
    void lockOrderIsOwnerCheckThenValidationThenTripLockThenExpiryThenChecksThenInsert() {
        service.create(jwt, TRIP, BODY);

        InOrder order = inOrder(trips, repo);
        order.verify(trips).requireOwner(OWNER, TRIP);
        order.verify(trips).lockAsOwner(OWNER, TRIP);
        order.verify(repo).expireDue(TRIP);
        order.verify(trips).hasMemberWithEmail(TRIP, "alice@example.com");
        order.verify(repo).pendingExists(TRIP, "alice@example.com");
        order.verify(trips).memberCount(TRIP);
        order.verify(repo).countPending(TRIP);
        order.verify(repo).countSentLastHour(TRIP);
        order.verify(repo).insertPending(TRIP, "alice@example.com", OWNER);
    }

    // ---- create: authorization before validation

    @Test
    void aNonOwnerGetsTheAuthorizationErrorEvenWithAGarbageBodyAndNothingElseRuns() {
        doThrow(new ErrorResponseException(HttpStatus.NOT_FOUND)).when(trips).requireOwner(OWNER, TRIP);

        for (String body : new String[] {"not json", "{\"email\":5}", "{}", "[]", null, "{\"email\":\"@@\"}"}) {
            assertThatThrownBy(() -> service.create(jwt, TRIP, body == null ? null : body.getBytes())).satisfies(t -> expectProblem(t, HttpStatus.NOT_FOUND, null));
        }
        verify(trips, never()).lockAsOwner(any(), any());
        verifyNoInteractions(repo, notifier);
        assertThat(events).isEmpty(); // no transaction was even opened
    }

    @Test
    void aMemberWhoIsNotTheOwnerGetsForbiddenBeforeTheBodyIsLookedAt() {
        doThrow(new ErrorResponseException(HttpStatus.FORBIDDEN)).when(trips).requireOwner(OWNER, TRIP);

        assertThatThrownBy(() -> service.create(jwt, TRIP, "{\"email\":[]}".getBytes()))
                .satisfies(t -> expectProblem(t, HttpStatus.FORBIDDEN, null));
        verifyNoInteractions(repo, notifier);
    }

    @Test
    void anInvalidBodyIsA400WithoutLockOrTransaction() {
        assertThatThrownBy(() -> service.create(jwt, TRIP, "{\"email\":\"nope\"}".getBytes()))
                .satisfies(t -> expectProblem(t, HttpStatus.BAD_REQUEST, null));
        verify(trips, never()).lockAsOwner(any(), any());
        assertThat(events).isEmpty();
    }

    @Test
    void theOwnerRoleIsCheckedAgainUnderTheLockAndATripDeletedMeanwhileIsA404WithoutNotification() {
        doThrow(new ErrorResponseException(HttpStatus.NOT_FOUND)).when(trips).lockAsOwner(OWNER, TRIP);

        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY)).satisfies(t -> expectProblem(t, HttpStatus.NOT_FOUND, null));
        assertThat(events).containsExactly("begin", "rollback");
        verifyNoInteractions(notifier);
        verify(repo, never()).insertPending(any(), any(), any());
    }

    // ---- create: precedence of the business rules

    @Test
    void alreadyMemberBeatsEveryOtherRule() {
        when(trips.hasMemberWithEmail(TRIP, "alice@example.com")).thenReturn(true);
        when(repo.pendingExists(any(), any())).thenReturn(true);
        when(trips.memberCount(TRIP)).thenReturn(50);
        when(repo.countPending(TRIP)).thenReturn(20);
        when(repo.countSentLastHour(TRIP)).thenReturn(30);

        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY))
                .satisfies(t -> expectProblem(t, HttpStatus.CONFLICT, "already_member"));
        assertThat(events).containsExactly("begin", "rollback");
        verifyNoInteractions(notifier);
    }

    @Test
    void aDuplicateIsReportedAsDuplicateEvenWhenTheTripIsFullOrOverALimit() {
        when(repo.pendingExists(TRIP, "alice@example.com")).thenReturn(true);
        when(trips.memberCount(TRIP)).thenReturn(50);
        when(repo.countPending(TRIP)).thenReturn(20);
        when(repo.countSentLastHour(TRIP)).thenReturn(30);

        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY))
                .satisfies(t -> expectProblem(t, HttpStatus.CONFLICT, "already_pending"));
    }

    @Test
    void aFullTripIsA409BeforeTheLimitsAreCounted() {
        when(trips.memberCount(TRIP)).thenReturn(50);
        when(repo.countPending(TRIP)).thenReturn(20);
        when(repo.countSentLastHour(TRIP)).thenReturn(30);

        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY)).satisfies(t -> expectProblem(t, HttpStatus.CONFLICT, "trip_full"));
        verify(repo, never()).countPending(any());
    }

    @Test
    void the49thMemberStillLeavesRoomAndThe50thDoesNot() {
        when(trips.memberCount(TRIP)).thenReturn(49);
        assertThatCode(() -> service.create(jwt, TRIP, BODY)).doesNotThrowAnyException();
        when(trips.memberCount(TRIP)).thenReturn(50);
        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY)).satisfies(t -> expectProblem(t, HttpStatus.CONFLICT, "trip_full"));
    }

    @Test
    void thePendingLimitIsA429WithoutRetryAfterAndComesBeforeTheHourlyLimit() {
        when(repo.countPending(TRIP)).thenReturn(20);
        when(repo.countSentLastHour(TRIP)).thenReturn(30);

        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY)).satisfies(t -> {
            ErrorResponseException e = expectProblem(t, HttpStatus.TOO_MANY_REQUESTS, "pending_limit_reached");
            assertThat(e.getHeaders().containsHeader("Retry-After")).isFalse();
        });
        verify(repo, never()).countSentLastHour(any());
    }

    @Test
    void nineteenPendingStillAllowsOneMore() {
        when(repo.countPending(TRIP)).thenReturn(19);
        assertThatCode(() -> service.create(jwt, TRIP, BODY)).doesNotThrowAnyException();
    }

    @Test
    void theHourlyLimitIsA429WithRetryAfterFromTheOldestBlockingSend() {
        when(repo.countSentLastHour(TRIP)).thenReturn(31);
        when(repo.secondsUntilSendSlotFrees(TRIP, 1)).thenReturn(95L);

        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY)).satisfies(t -> {
            ErrorResponseException e = expectProblem(t, HttpStatus.TOO_MANY_REQUESTS, "hourly_limit_reached");
            assertThat(e.getHeaders().getFirst("Retry-After")).isEqualTo("95");
        });
        verify(repo, never()).insertPending(any(), any(), any());
    }

    @Test
    void retryAfterIsAtLeastOneSecond() {
        when(repo.countSentLastHour(TRIP)).thenReturn(30);
        when(repo.secondsUntilSendSlotFrees(eq(TRIP), anyInt())).thenReturn(0L);

        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY)).satisfies(t ->
                assertThat(expectProblem(t, HttpStatus.TOO_MANY_REQUESTS, "hourly_limit_reached")
                        .getHeaders().getFirst("Retry-After")).isEqualTo("1"));
    }

    @Test
    void twentyNineSendsInTheWindowStillAllowOneMore() {
        when(repo.countSentLastHour(TRIP)).thenReturn(29);
        assertThatCode(() -> service.create(jwt, TRIP, BODY)).doesNotThrowAnyException();
    }

    @Test
    void aLostDuplicateRaceAtInsertTimeIsAlreadyPendingNotA500() {
        when(repo.insertPending(eq(TRIP), anyString(), eq(OWNER))).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.create(jwt, TRIP, BODY))
                .satisfies(t -> expectProblem(t, HttpStatus.CONFLICT, "already_pending"));
        verifyNoInteractions(notifier);
    }

    // ---- notifier

    @Test
    void aFailingNotifierNeverFailsTheCreation() {
        doThrow(new IllegalStateException("smtp password=hunter2 for alice@example.com"))
                .when(notifier).onInvitationCreated(any());

        Invitation created = service.create(jwt, TRIP, BODY);

        assertThat(created.inviteeEmail()).isEqualTo("alice@example.com");
        assertThat(events).containsExactly("begin", "commit");
    }

    // ---- list

    @Test
    void listDefaultsToPendingAndAllIsAccepted() {
        service.list(jwt, TRIP, null);
        service.list(jwt, TRIP, "PENDING");
        service.list(jwt, TRIP, "ALL");

        verify(repo, org.mockito.Mockito.times(2)).list(TRIP, true);
        verify(repo).list(TRIP, false);
    }

    @Test
    void listRejectsAnythingElseStrictlyButOnlyAfterAuthorization() {
        for (String bad : new String[] {"all", "pending", "", " ", "EXPIRED", "PENDING,ALL", "x".repeat(500)}) {
            assertThatThrownBy(() -> service.list(jwt, TRIP, bad)).satisfies(t -> {
                ErrorResponseException e = expectProblem(t, HttpStatus.BAD_REQUEST, null);
                assertThat(e.getBody().getProperties().toString()).doesNotContain(bad.isBlank() ? "\u0000" : bad);
            });
        }
        verify(repo, never()).list(any(), org.mockito.ArgumentMatchers.anyBoolean());

        doThrow(new ErrorResponseException(HttpStatus.NOT_FOUND)).when(trips).requireOwner(OWNER, TRIP);
        assertThatThrownBy(() -> service.list(jwt, TRIP, "garbage")).satisfies(t -> expectProblem(t, HttpStatus.NOT_FOUND, null));
    }

    @Test
    void listChecksTheRoleAgainAfterReadingSoAFormerOwnerGetsNothing() {
        // The first check passes; ownership is transferred before the second one.
        org.mockito.Mockito.doNothing().doThrow(new ErrorResponseException(HttpStatus.FORBIDDEN))
                .when(trips).requireOwner(OWNER, TRIP);

        assertThatThrownBy(() -> service.list(jwt, TRIP, null))
                .satisfies(t -> expectProblem(t, HttpStatus.FORBIDDEN, null));

        verify(repo).list(TRIP, true);
    }

    // ---- revoke

    @Test
    void revokeTakesTheTripLockThenUpdatesScopedByTripAndId() {
        UUID id = UUID.randomUUID();
        when(repo.revoke(TRIP, id)).thenReturn(1);

        service.revoke(jwt, TRIP, id);

        InOrder order = inOrder(trips, repo);
        order.verify(trips).requireOwner(OWNER, TRIP);
        order.verify(trips).lockAsOwner(OWNER, TRIP);
        order.verify(repo).revoke(TRIP, id);
        assertThat(events).containsExactly("begin", "commit");
        verify(repo, never()).find(any(), any());
    }

    @Test
    void revokeOfAnUnknownOrForeignInvitationIsA404() {
        UUID id = UUID.randomUUID();
        when(repo.revoke(TRIP, id)).thenReturn(0);
        when(repo.find(TRIP, id)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.revoke(jwt, TRIP, id)).satisfies(t -> {
            ErrorResponseException e = expectProblem(t, HttpStatus.NOT_FOUND, null);
            assertThat(e.getBody().getDetail()).isEqualTo("Invitation not found.");
        });
    }

    @Test
    void revokeIsIdempotentForARevokedInvitation() {
        UUID id = UUID.randomUUID();
        when(repo.find(TRIP, id)).thenReturn(Optional.of(stored(InvitationStatus.REVOKED, InvitationStatus.REVOKED)));

        assertThatCode(() -> service.revoke(jwt, TRIP, id)).doesNotThrowAnyException();
        assertThat(events).containsExactly("begin", "commit");
    }

    @Test
    void revokeOfAcceptedDeclinedExpiredOrEffectivelyExpiredIs409() {
        UUID id = UUID.randomUUID();
        for (Invitation i : List.of(stored(InvitationStatus.ACCEPTED, InvitationStatus.ACCEPTED),
                stored(InvitationStatus.DECLINED, InvitationStatus.DECLINED),
                stored(InvitationStatus.EXPIRED, InvitationStatus.EXPIRED),
                stored(InvitationStatus.PENDING, InvitationStatus.EXPIRED))) {
            when(repo.find(TRIP, id)).thenReturn(Optional.of(i));
            assertThatThrownBy(() -> service.revoke(jwt, TRIP, id))
                    .satisfies(t -> expectProblem(t, HttpStatus.CONFLICT, "invitation_not_pending"));
        }
    }

    @Test
    void revokeByANonOwnerNeverLocksOrTouchesInvitations() {
        doThrow(new ErrorResponseException(HttpStatus.FORBIDDEN)).when(trips).requireOwner(OWNER, TRIP);

        assertThatThrownBy(() -> service.revoke(jwt, TRIP, UUID.randomUUID()))
                .satisfies(t -> expectProblem(t, HttpStatus.FORBIDDEN, null));
        verify(trips, never()).lockAsOwner(any(), any());
        verifyNoInteractions(repo);
    }

    @Test
    void revokeOnATripDeletedWhileWaitingForTheLockIsA404() {
        doThrow(new ErrorResponseException(HttpStatus.NOT_FOUND)).when(trips).lockAsOwner(OWNER, TRIP);

        assertThatThrownBy(() -> service.revoke(jwt, TRIP, UUID.randomUUID()))
                .satisfies(t -> expectProblem(t, HttpStatus.NOT_FOUND, null));
        verifyNoInteractions(repo);
    }

    @Test
    void anUnusableSubjectIsRejectedBeforeAnythingElse() {
        Jwt bad = Jwt.withTokenValue("t").header("alg", "none").subject("not-a-uuid").build();

        assertThatThrownBy(() -> service.create(bad, TRIP, BODY))
                .isInstanceOf(org.springframework.security.authentication.BadCredentialsException.class);
        verifyNoInteractions(trips, repo);
    }
}
