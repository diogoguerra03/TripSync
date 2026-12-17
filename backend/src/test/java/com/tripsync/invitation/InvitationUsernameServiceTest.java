package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.tripsync.trip.TripOwnership;
import com.tripsync.user.UsernameThrottle;
import com.tripsync.user.UsernameThrottledException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/** The ORDER of the username path, without a database. */
class InvitationUsernameServiceTest {

    private static final UUID TRIP = UUID.randomUUID();
    private static final UUID OWNER = UUID.randomUUID();
    private static final UUID INVITEE = UUID.randomUUID();

    private final InvitationRepository repo = mock(InvitationRepository.class);
    private final TripOwnership trips = mock(TripOwnership.class);
    private final UsernameThrottle throttle = mock(UsernameThrottle.class);
    private final PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
    private final Jwt jwt = Jwt.withTokenValue("t").header("alg", "none").subject(OWNER.toString()).build();
    private InvitationService service;

    @BeforeEach
    void setUp() {
        when(transactions.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        service = new InvitationService(repo, trips, new TransactionTemplate(transactions),
                mock(InvitationNotifier.class), new JsonMapper(), throttle,
                mock(com.tripsync.trip.TripChanges.class), InvitationEmailQueue.NONE);
        Instant now = Instant.now();
        when(repo.findUserIdByUsername("diogo")).thenReturn(Optional.of(INVITEE));
        when(repo.insertPendingForUser(TRIP, INVITEE, OWNER)).thenReturn(Optional.of(new Invitation(UUID.randomUUID(),
                TRIP, null, INVITEE, "diogo", InvitationStatus.PENDING, InvitationStatus.PENDING, now, now,
                now.plusSeconds(60))));
        when(trips.memberCount(TRIP)).thenReturn(1);
    }

    private void create(String json) {
        service.create(jwt, TRIP, json.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void ownerCheckThrottleLookupThenTheLockedChecksAndInsert() {
        create("{\"username\":\" @Diogo \"}");

        InOrder order = inOrder(trips, throttle, repo, transactions);
        order.verify(trips).requireOwner(OWNER, TRIP);
        order.verify(throttle).acquire(OWNER);
        order.verify(repo).findUserIdByUsername("diogo");
        order.verify(transactions).getTransaction(any());
        order.verify(trips).lockAsOwner(OWNER, TRIP);
        order.verify(repo).expireDue(TRIP);
        order.verify(trips).hasMember(TRIP, INVITEE);
        order.verify(repo).pendingExistsForUser(TRIP, INVITEE);
        order.verify(repo).countPending(TRIP);
        order.verify(repo).countSentLastHour(TRIP);
        order.verify(repo).insertPendingForUser(TRIP, INVITEE, OWNER);
        verify(trips, never()).hasMemberWithEmail(any(), any());
    }

    @Test
    void anEmailInvitationNeverTouchesTheThrottleOrTheLookup() {
        Instant now = Instant.now();
        when(repo.insertPending(TRIP, "a@b.co", OWNER)).thenReturn(Optional.of(new Invitation(UUID.randomUUID(), TRIP,
                "a@b.co", null, null, InvitationStatus.PENDING, InvitationStatus.PENDING, now, now, now.plusSeconds(60))));

        create("{\"email\":\"a@b.co\"}");

        verify(repo).insertPending(TRIP, "a@b.co", OWNER);
        verifyNoInteractions(throttle);
        verify(repo, never()).findUserIdByUsername(any());
    }

    @Test
    void aThrottledRequestLooksNothingUp() {
        doThrow(new UsernameThrottledException(5)).when(throttle).acquire(OWNER);

        assertThatThrownBy(() -> create("{\"username\":\"diogo\"}")).isInstanceOf(UsernameThrottledException.class);

        verifyNoInteractions(repo, transactions);
    }

    @Test
    void anInvalidUsernameCountsAgainstTheThrottleButIsNeverLookedUp() {
        assertThatThrownBy(() -> create("{\"username\":\"d!\"}"))
                .isInstanceOf(InvitationValidationException.class);

        verify(throttle).acquire(OWNER);
        verifyNoInteractions(repo, transactions);
    }

    @Test
    void anUnknownUsernameOpensNoTransaction() {
        assertThatThrownBy(() -> create("{\"username\":\"nobody\"}")).isInstanceOf(InviteeNotFoundException.class);

        verifyNoInteractions(transactions);
        verify(trips, never()).lockAsOwner(any(), any());
    }

    @Test
    void aNonOwnerIsRefusedBeforeTheThrottleAndTheLookup() {
        doThrow(new IllegalStateException("not owner")).when(trips).requireOwner(OWNER, TRIP);

        assertThatThrownBy(() -> create("{\"username\":\"diogo\"}")).isInstanceOf(IllegalStateException.class);

        verifyNoInteractions(throttle, repo);
    }

    @Test
    void aShapeErrorConsumesNoThrottle() {
        assertThatThrownBy(() -> create("{\"username\":\"diogo\",\"email\":\"a@b.co\"}"))
                .isInstanceOf(InvitationValidationException.class);

        verifyNoInteractions(throttle, repo);
    }
}
