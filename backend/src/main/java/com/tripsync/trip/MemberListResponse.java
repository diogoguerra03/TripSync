package com.tripsync.trip;

import java.util.List;

/** Members of a trip, OWNER first, then by joinedAt, then userId. At most 50 items, no pagination yet. */
public record MemberListResponse(List<MemberResponse> items) {

    static MemberListResponse from(List<MemberView> members) {
        return new MemberListResponse(members.stream().map(MemberResponse::from).toList());
    }
}
