package com.tripsync.invitation;

import java.util.List;

/** At most 100 invitations, newest first (createdAt, then id), no pagination yet. */
public record InvitationListResponse(List<InvitationResponse> items) {

    static InvitationListResponse from(List<Invitation> invitations) {
        return new InvitationListResponse(invitations.stream().map(InvitationResponse::from).toList());
    }
}
