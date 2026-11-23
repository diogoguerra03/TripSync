package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

/** The 403-vs-404 rule, without a database: non-member == missing == 404; member lacking the role == 403. */
class TripAccessTest {

    private static final UUID USER = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");

    private TripMemberRepository members;
    private TripAccess access;

    @BeforeEach
    void setUp() {
        members = mock(TripMemberRepository.class);
        access = new TripAccess(members);
    }

    @Test
    void anOwnerPassesBothChecksAndTheMembershipCarriesTheRole() {
        when(members.findRole(TRIP, USER)).thenReturn(Optional.of(TripRole.OWNER));

        assertThat(access.requireMember(USER, TRIP)).isEqualTo(new TripMembership(TRIP, USER, TripRole.OWNER));
        assertThat(access.requireOwner(USER, TRIP).role()).isEqualTo(TripRole.OWNER);
    }

    @Test
    void aPlainMemberPassesRequireMemberButIsForbiddenByRequireOwner() {
        when(members.findRole(TRIP, USER)).thenReturn(Optional.of(TripRole.MEMBER));

        assertThat(access.requireMember(USER, TRIP).role()).isEqualTo(TripRole.MEMBER);
        assertThatThrownBy(() -> access.requireOwner(USER, TRIP))
                .isInstanceOfSatisfying(TripForbiddenException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
                    assertThat(e.getBody().getDetail()).isEqualTo("You do not have permission to do this.");
                    assertThat(e.getBody().getTitle()).isEqualTo("Forbidden");
                });
    }

    @Test
    void aNonMemberAndAMissingTripGetTheSame404ForBothChecks() {
        when(members.findRole(TRIP, USER)).thenReturn(Optional.empty());
        UUID missing = UUID.randomUUID();
        when(members.findRole(missing, USER)).thenReturn(Optional.empty());

        TripNotFoundException member = (TripNotFoundException) org.assertj.core.api.Assertions
                .catchThrowable(() -> access.requireMember(USER, TRIP));
        TripNotFoundException owner = (TripNotFoundException) org.assertj.core.api.Assertions
                .catchThrowable(() -> access.requireOwner(USER, TRIP));
        TripNotFoundException gone = (TripNotFoundException) org.assertj.core.api.Assertions
                .catchThrowable(() -> access.requireOwner(USER, missing));

        for (TripNotFoundException e : new TripNotFoundException[] {member, owner, gone}) {
            assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
            assertThat(e.getBody()).isEqualTo(member.getBody());
            assertThat(e.getBody().getDetail()).isEqualTo("Trip not found.");
        }
    }

    @Test
    void theAnswerComesFromTheMembershipTableForTheGivenPairEveryTimeWithoutCaching() {
        when(members.findRole(TRIP, USER)).thenReturn(Optional.of(TripRole.MEMBER), Optional.empty());

        access.requireMember(USER, TRIP);
        assertThatThrownBy(() -> access.requireMember(USER, TRIP)).isInstanceOf(TripNotFoundException.class);

        verify(members, org.mockito.Mockito.times(2)).findRole(TRIP, USER);
        verifyNoMoreInteractions(members);
    }

    @Test
    void theExceptionsCarryNoIdentifiers() {
        for (var e : new org.springframework.web.ErrorResponseException[] {
                new TripForbiddenException(), new TripNotFoundException(), new MemberNotFoundException(),
                TripConflictException.ownerCannotBeRemoved(), TripConflictException.ownerCannotLeave()}) {
            assertThat(e.getBody().getDetail()).doesNotContain(USER.toString(), TRIP.toString());
            assertThat(e.getMessage()).doesNotContain(USER.toString(), TRIP.toString());
        }
    }
}
