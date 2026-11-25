package com.tripsync.invitation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** An invitation has exactly one invitee identity, and its responses never mix or leak the two. */
class InvitationIdentityTest {

    private static final Instant T = Instant.parse("2030-01-01T00:00:00Z");

    private static Invitation of(String email, UUID user, String username) {
        return new Invitation(UUID.randomUUID(), UUID.randomUUID(), email, user, username, InvitationStatus.PENDING,
                InvitationStatus.PENDING, T, T, T.plusSeconds(60));
    }

    @Test
    void neitherAndBothIdentitiesAreRefused() {
        assertThatThrownBy(() -> of(null, null, null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> of("a@example.com", UUID.randomUUID(), null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void anEmailInvitationIsReportedAsEmailWithoutAUsername() {
        InvitationResponse r = InvitationResponse.from(of("a@example.com", null, null));
        assertThat(r.inviteeType()).isEqualTo("EMAIL");
        assertThat(r.inviteeEmail()).isEqualTo("a@example.com");
        assertThat(r.inviteeUsername()).isNull();
    }

    @Test
    void aUserBoundInvitationHasNoEmailAndMayHaveNoUsername() {
        InvitationResponse named = InvitationResponse.from(of(null, UUID.randomUUID(), "bea.s"));
        assertThat(named.inviteeType()).isEqualTo("USER");
        assertThat(named.inviteeEmail()).isNull();
        assertThat(named.inviteeUsername()).isEqualTo("bea.s");
        InvitationResponse unnamed = InvitationResponse.from(of(null, UUID.randomUUID(), null));
        assertThat(unnamed.inviteeType()).isEqualTo("USER");
        assertThat(unnamed.inviteeUsername()).isNull();
    }
}
