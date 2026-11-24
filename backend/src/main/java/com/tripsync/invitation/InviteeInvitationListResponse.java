package com.tripsync.invitation;

import java.util.List;

/** The caller's pending, unexpired invitations, newest first, at most 100. */
public record InviteeInvitationListResponse(List<InviteeInvitationResponse> items) {

    static InviteeInvitationListResponse from(List<InviteeInvitation> invitations) {
        return new InviteeInvitationListResponse(invitations.stream().map(InviteeInvitationResponse::from).toList());
    }
}
