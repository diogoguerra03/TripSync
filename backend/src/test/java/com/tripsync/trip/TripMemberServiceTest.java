package com.tripsync.trip;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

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

class TripMemberServiceTest {

    private static final UUID ME = UUID.fromString("11111111-1111-1111-1111-111111111111");
    private static final UUID TARGET = UUID.fromString("22222222-2222-2222-2222-222222222222");
    private static final UUID TRIP = UUID.fromString("33333333-3333-3333-3333-333333333333");

    private TripMemberRepository members;
    private TripAccess access;
    private TripMemberService service;

    @BeforeEach
    void setUp() {
        members = mock(TripMemberRepository.class);
        access = mock(TripAccess.class);
        service = new TripMemberService(members, access);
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
    void ownerRemovesAMemberAfterTheOwnerCheck() {
        when(members.deleteMember(TRIP, TARGET)).thenReturn(1);

        service.remove(token(ME.toString()), TRIP, TARGET);

        InOrder order = inOrder(access, members);
        order.verify(access).requireOwner(ME, TRIP);
        order.verify(members).deleteMember(TRIP, TARGET);
        verifyNoMoreInteractions(members);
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

    // ---- leave

    @Test
    void aMemberLeavesWithOneStatementAndNoOwnerCheck() {
        when(members.deleteMember(TRIP, ME)).thenReturn(1);

        service.leave(token(ME.toString()), TRIP);

        verify(members).deleteMember(TRIP, ME);
        verifyNoMoreInteractions(members);
        verifyNoInteractions(access);
    }

    @Test
    void theOwnerCannotLeave() {
        when(members.deleteMember(TRIP, ME)).thenReturn(0);
        when(members.findRole(TRIP, ME)).thenReturn(Optional.of(TripRole.OWNER));

        assertThatThrownBy(() -> service.leave(token(ME.toString()), TRIP))
                .isInstanceOfSatisfying(TripConflictException.class,
                        e -> assertThat(e.getBody().getDetail()).isEqualTo("The trip owner cannot leave the trip."));
    }

    @Test
    void aNonMemberIncludingARepeatedLeaveGetsTheTripNotFound404() {
        when(members.deleteMember(TRIP, ME)).thenReturn(0);
        when(members.findRole(TRIP, ME)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.leave(token(ME.toString()), TRIP)).isInstanceOf(TripNotFoundException.class);
    }

    @Test
    void unusableSubjectIs401AndNeverQueries() {
        assertThatThrownBy(() -> service.list(token("nope"), TRIP)).isInstanceOf(BadCredentialsException.class);
        assertThatThrownBy(() -> service.remove(token(null), TRIP, TARGET)).isInstanceOf(BadCredentialsException.class);
        assertThatThrownBy(() -> service.leave(token("nope"), TRIP)).isInstanceOf(BadCredentialsException.class);
        verifyNoInteractions(members, access);
        verify(members, never()).deleteMember(any(), any());
    }
}
