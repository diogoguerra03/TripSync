package com.tripsync.trip;

import java.time.Instant;
import java.util.UUID;

/** A member of a trip. No email: members only learn each other's display name. role is OWNER or MEMBER. */
public record MemberResponse(UUID userId, String displayName, String role, Instant joinedAt) {

    static MemberResponse from(MemberView member) {
        return new MemberResponse(member.userId(), member.displayName(), member.role().name(), member.joinedAt());
    }
}
