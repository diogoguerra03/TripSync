package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import com.tripsync.auth.EmailVerification;
import com.tripsync.auth.EmailVerificationException;
import com.tripsync.auth.VerificationThrottledException;
import com.tripsync.auth.VerifiedEmail;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.data.domain.Limit;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

class TripMemberServiceTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TARGET = UUID.fromString("22222222-2222-2222-2222-222222222222");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");

    private TripMemberRepository members;
    private TripAccess access;
    private TripRepository trips;
    private MemberDeparture departure;
    private EmailVerification verification;
    private final PlatformTransactionManager transactions = mock(PlatformTransactionManager.class);
    private TripMemberService service;
    private TripChanges changes;

    @BeforeEach
    void setUp() {
        members = mock(TripMemberRepository.class);
        access = mock(TripAccess.class);
        trips = mock(TripRepository.class);
        departure = mock(MemberDeparture.class);
        verification = mock(EmailVerification.class);
        changes = mock(TripChanges.class);
        when(transactions.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        when(trips.lockById(TRIP)).thenReturn(Optional.of(TRIP));
        service = new TripMemberService(members, access, trips, departure, verification,
                new TransactionTemplate(transactions), changes);
    }

    private void iAmAMember() {
        when(members.findRole(TRIP, ME)).thenReturn(Optional.of(TripRole.MEMBER));
    }

    private static Jwt token(String subject) {
        Jwt.Builder builder = Jwt.withTokenValue("t").header("alg", "ES256").claim("email", "me@example.com");
        if (subject != null) {
            builder.subject(subject);
        }
        return builder.build();
    }

    // ---- list

    @Test
    void listReturnsTheMembersOfTheCallersTripWithTheCapAndTheCallerInTheSameStatement() {
        MemberView owner = new MemberView(ME, "Owner", TripRole.OWNER, Instant.parse("2026-01-01T00:00:00Z"));
        when(members.findMembers(TRIP, ME, Limit.of(50))).thenReturn(List.of(owner));

        assertThat(service.list(token(ME.toString()), TRIP)).containsExactly(owner);

        verify(members).findMembers(TRIP, ME, Limit.of(TripMemberRepository.MEMBER_LIMIT));
        verifyNoMoreInteractions(members);
    }

    @Test
    void listOfANonMemberOrMissingTripIsTheTripNotFound404() {
        when(members.findMembers(any(), any(), any())).thenReturn(List.of());

        assertThatThrownBy(() -> service.list(token(TARGET.toString()), TRIP))
                .isInstanceOfSatisfying(TripNotFoundException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
                    assertThat(e.getBody().getDetail()).isEqualTo("Trip not found.");
                });
    }

    // ---- remove

    @Test
    void ownerRemovesAMemberUnderTheTripLockAndRecordsTheDepartureWithoutAnyEmail() {
        when(members.deleteMember(TRIP, TARGET)).thenReturn(1);

        service.remove(token(ME.toString()), TRIP, TARGET);

        InOrder order = inOrder(access, trips, members, departure, transactions);
        order.verify(access).requireOwner(ME, TRIP);
        order.verify(trips).lockById(TRIP);
        order.verify(access).requireOwner(ME, TRIP);
        order.verify(members).deleteMember(TRIP, TARGET);
        order.verify(departure).memberDeparted(TRIP, TARGET, null);
        order.verify(transactions).commit(any());
        verify(changes).memberRemoved(TRIP, TARGET);
        verify(changes).changed(TRIP, TripArea.membershipAreas());
        verifyNoMoreInteractions(members);
        verifyNoInteractions(verification);
    }

    @Test
    void aFailingCleanupRollsTheRemovalBack() {
        when(members.deleteMember(TRIP, TARGET)).thenReturn(1);
        doThrow(new IllegalStateException("boom")).when(departure).memberDeparted(TRIP, TARGET, null);

        assertThatThrownBy(() -> service.remove(token(ME.toString()), TRIP, TARGET))
                .isInstanceOf(IllegalStateException.class);

        verify(transactions).rollback(any());
        verify(transactions, never()).commit(any());
    }

    @Test
    void removeByAMemberIs403AndByANonMemberIs404AndNothingIsDeleted() {
        doThrow(new TripForbiddenException()).when(access).requireOwner(ME, TRIP);
        assertThatThrownBy(() -> service.remove(token(ME.toString()), TRIP, TARGET))
                .isInstanceOf(TripForbiddenException.class);

        doThrow(new TripNotFoundException()).when(access).requireOwner(ME, TRIP);
        assertThatThrownBy(() -> service.remove(token(ME.toString()), TRIP, TARGET))
                .isInstanceOf(TripNotFoundException.class);

        verifyNoInteractions(members);
    }

    @Test
    void removingTheOwnerRowIsAConflictIncludingTheOwnerRemovingThemself() {
        when(members.deleteMember(any(), any())).thenReturn(0);
        when(members.findRole(TRIP, ME)).thenReturn(Optional.of(TripRole.OWNER));

        assertThatThrownBy(() -> service.remove(token(ME.toString()), TRIP, ME))
                .isInstanceOfSatisfying(TripConflictException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
                    assertThat(e.getBody().getDetail()).isEqualTo("The trip owner cannot be removed.");
                });
    }

    @Test
    void removingANonMemberOrRepeatingTheRemovalIsMemberNotFound() {
        when(members.deleteMember(TRIP, TARGET)).thenReturn(0);
        when(members.findRole(TRIP, TARGET)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.remove(token(ME.toString()), TRIP, TARGET))
                .isInstanceOfSatisfying(MemberNotFoundException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
                    assertThat(e.getBody().getDetail()).isEqualTo("Member not found.");
                });
    }

    // ---- ownership transfer

    private void everySwapStatementChangesOneRow() {
        when(members.findRole(TRIP, TARGET)).thenReturn(Optional.of(TripRole.MEMBER));
        when(members.demoteOwner(TRIP, ME)).thenReturn(1);
        when(members.promoteMember(TRIP, TARGET)).thenReturn(1);
        when(trips.changeOwner(TRIP, ME, TARGET)).thenReturn(1);
    }

    @Test
    void transferLocksRechecksThenDemotesBeforePromotingInOneTransactionWithNoSideEffects() {
        everySwapStatementChangesOneRow();

        service.transferOwnership(token(ME.toString()), TRIP, TARGET);

        InOrder order = inOrder(access, trips, members, transactions);
        order.verify(access).requireOwner(ME, TRIP);
        order.verify(trips).lockById(TRIP);
        order.verify(access).requireOwner(ME, TRIP);
        order.verify(members).findRole(TRIP, TARGET);
        order.verify(members).demoteOwner(TRIP, ME);
        order.verify(members).promoteMember(TRIP, TARGET);
        order.verify(trips).changeOwner(TRIP, ME, TARGET);
        order.verify(transactions).commit(any());
        verifyNoInteractions(departure, verification);
    }

    @Test
    void transferRefusedForANonOwnerNeverLocksOrReadsTheTarget() {
        doThrow(new TripForbiddenException()).when(access).requireOwner(ME, TRIP);
        assertThatThrownBy(() -> service.transferOwnership(token(ME.toString()), TRIP, TARGET))
                .isInstanceOf(TripForbiddenException.class);

        doThrow(new TripNotFoundException()).when(access).requireOwner(ME, TRIP);
        assertThatThrownBy(() -> service.transferOwnership(token(ME.toString()), TRIP, TARGET))
                .isInstanceOf(TripNotFoundException.class);

        verifyNoInteractions(trips, members);
    }

    @Test
    void transferToANonMemberOrToTheOwnerWritesNothing() {
        when(members.findRole(TRIP, TARGET)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.transferOwnership(token(ME.toString()), TRIP, TARGET))
                .isInstanceOfSatisfying(MemberNotFoundException.class,
                        e -> assertThat(e.getBody().getProperties()).containsEntry("code", "member_not_found"));

        when(members.findRole(TRIP, ME)).thenReturn(Optional.of(TripRole.OWNER));
        assertThatThrownBy(() -> service.transferOwnership(token(ME.toString()), TRIP, ME))
                .isInstanceOfSatisfying(TripConflictException.class,
                        e -> assertThat(e.getBody().getProperties()).containsEntry("code", "target_already_owner"));

        verify(members, never()).demoteOwner(any(), any());
        verify(members, never()).promoteMember(any(), any());
        verify(trips, never()).changeOwner(any(), any(), any());
    }

    @Test
    void anUnexpectedRowCountAtAnyStepRollsTheWholeTransferBack() {
        for (int failing = 0; failing < 3; failing++) {
            reset(transactions);
            when(transactions.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
            everySwapStatementChangesOneRow();
            if (failing == 0) {
                when(members.demoteOwner(TRIP, ME)).thenReturn(0);
            } else if (failing == 1) {
                when(members.promoteMember(TRIP, TARGET)).thenReturn(0);
            } else {
                when(trips.changeOwner(TRIP, ME, TARGET)).thenReturn(0);
            }

            assertThatThrownBy(() -> service.transferOwnership(token(ME.toString()), TRIP, TARGET))
                    .isInstanceOf(IllegalStateException.class);

            verify(transactions).rollback(any());
            verify(transactions, never()).commit(any());
        }
    }

    // ---- leave

    @Test
    void aMemberVerifiesFirstThenLeavesUnderTheLockWithTheVerifiedEmail() {
        iAmAMember();
        when(verification.verify("t", ME)).thenReturn(new VerifiedEmail(ME, " Me@Example.COM "));
        when(members.deleteMember(TRIP, ME)).thenReturn(1);

        service.leave(token(ME.toString()), TRIP);

        InOrder order = inOrder(verification, trips, members, departure);
        order.verify(verification).verify("t", ME);
        order.verify(trips).lockById(TRIP);
        order.verify(members).deleteMember(TRIP, ME);
        order.verify(departure).memberDeparted(TRIP, ME, "me@example.com");
        verifyNoInteractions(access);
        verify(changes).memberRemoved(TRIP, ME);
        verify(changes).changed(TRIP, TripArea.membershipAreas());
    }

    @Test
    void leavingDoesNotDependOnVerification() {
        iAmAMember();
        when(members.deleteMember(TRIP, ME)).thenReturn(1);
        for (RuntimeException unavailable : new RuntimeException[] {
            new EmailVerificationException(EmailVerificationException.Reason.UNAVAILABLE),
            mock(VerificationThrottledException.class)}) {
            doThrow(unavailable).when(verification).verify("t", ME);
            service.leave(token(ME.toString()), TRIP);
        }
        // An answer for somebody else is not trusted either.
        reset(verification);
        when(verification.verify("t", ME)).thenReturn(new VerifiedEmail(TARGET, "other@example.com"));
        service.leave(token(ME.toString()), TRIP);

        verify(departure, times(3)).memberDeparted(TRIP, ME, null);
    }

    @Test
    void theOwnerCannotLeaveAndIsNotVerified() {
        when(members.findRole(TRIP, ME)).thenReturn(Optional.of(TripRole.OWNER));

        assertThatThrownBy(() -> service.leave(token(ME.toString()), TRIP))
                .isInstanceOfSatisfying(TripConflictException.class,
                        e -> assertThat(e.getBody().getDetail()).isEqualTo("The trip owner cannot leave the trip."));
        verifyNoInteractions(verification, departure, trips);
    }

    @Test
    void aNonMemberGetsTheTripNotFound404AndIsNotVerified() {
        when(members.findRole(TRIP, ME)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.leave(token(ME.toString()), TRIP)).isInstanceOf(TripNotFoundException.class);
        verifyNoInteractions(verification, departure, trips);
    }

    @Test
    void losingTheMembershipWhileWaitingForTheLockIsA404WithNoCleanup() {
        when(members.findRole(TRIP, ME)).thenReturn(Optional.of(TripRole.MEMBER), Optional.empty());
        when(members.deleteMember(TRIP, ME)).thenReturn(0);

        assertThatThrownBy(() -> service.leave(token(ME.toString()), TRIP)).isInstanceOf(TripNotFoundException.class);
        verifyNoInteractions(departure);
    }

    @Test
    void unusableSubjectIs401AndNeverQueries() {
        assertThatThrownBy(() -> service.list(token("nope"), TRIP)).isInstanceOf(BadCredentialsException.class);
        assertThatThrownBy(() -> service.remove(token(null), TRIP, TARGET)).isInstanceOf(BadCredentialsException.class);
        assertThatThrownBy(() -> service.leave(token("nope"), TRIP)).isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(members, access, verification, departure);
        verify(members, never()).deleteMember(any(), any());
    }
}
