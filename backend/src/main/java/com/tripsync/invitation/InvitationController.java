package com.tripsync.invitation;

import com.tripsync.trip.PathIds;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Invitations of a trip, managed by its OWNER. Who the caller is comes only from the JWT subject; the service
 * decides authorization before it looks at the body or the query. A non-member gets the same 404 as for a
 * missing trip, a plain member 403. Ids are parsed strictly (generic 400, never echoed).
 *
 * <pre>
 * POST   /api/v1/trips/{tripId}/invitations
 *        body exactly one of { "email": string } | { "username": string }  (a null value counts as absent;
 *        other keys, e.g. invitedBy/ownerId/inviteeUserId, are ignored). A username may carry surrounding
 *        whitespace, one leading '@' and upper case; it is resolved once to the user, who is then the invitee.
 *        201 + Location /api/v1/trips/{tripId}/invitations/{id} + InvitationResponse
 *        400 bad id; or (after authorization) malformed body; neither identity, or an unusable email - field
 *            "email"; both identities, or an unusable username - field "username"
 *            (errors:[{field, message}], never echoing the input)
 *        403 caller is a MEMBER | 404 not a member / missing trip | 404 code user_not_found (no such username)
 *        409 code already_member | already_pending | trip_full
 *        429 code pending_limit_reached (no Retry-After) | hourly_limit_reached (+ Retry-After seconds)
 *            | username_throttled (+ Retry-After; username bodies only)
 * GET    /api/v1/trips/{tripId}/invitations?status=PENDING|ALL   (default PENDING, strict upper case)
 *        200 { items: [InvitationResponse] } newest first (createdAt, id), at most 100.
 *        PENDING hides expired invitations; ALL shows every invitation with its EFFECTIVE status.
 *        400 unknown status (after authorization) | 403 | 404
 * DELETE /api/v1/trips/{tripId}/invitations/{invitationId}
 *        204 revoked (also when it already was REVOKED) | 403 | 404 trip (missing / not a member) or
 *        "Invitation not found." (no such invitation IN THIS TRIP) | 409 code invitation_not_pending
 *        (accepted, declined, expired) | 400 bad id
 * POST   /api/v1/trips/{tripId}/invitations/{invitationId}/resend   (no body; any body is ignored)
 *        200 InvitationResponse with the new lastSentAt (expiresAt is NOT extended). Records the logical send
 *        and calls the notifier; NO email is delivered in this phase (no provider installed).
 *        400 bad id | 403 MEMBER | 404 trip (missing / not a member) or "Invitation not found." (no such
 *        invitation IN THIS TRIP) | 409 code invitation_not_pending (revoked, accepted, declined, expired,
 *        pending-but-past-expiry: nothing is written) | 409 code invitation_not_resendable (a PENDING
 *        user-bound invitation: nothing is written or notified)
 *        429 code resend_cooldown (+ Retry-After: seconds until lastSentAt + 60 s) | hourly_limit_reached
 *        (+ Retry-After: until the count of send events drops below 30; creations and resends share the limit)
 * InvitationResponse: { id, tripId, inviteeType (EMAIL|USER), inviteeEmail (normalized; null when USER),
 * inviteeUsername (display only; null for EMAIL or an invitee without one), status (effective: PENDING|ACCEPTED|DECLINED|
 *        REVOKED|EXPIRED), createdAt, lastSentAt, expiresAt }
 * </pre>
 *
 * Problem bodies of 409/429 carry a machine {@code code} property. Final matrix of codes of this feature
 * (owner side here, invitee side in {@link InviteeInvitationController}):
 * <pre>
 * 404 user_not_found                                         owner create by username
 * 409 already_member | already_pending | trip_full          owner create (accept: trip_full)
 * 409 invitation_not_pending                                 owner revoke / resend on a non-open invitation
 * 409 invitation_not_resendable                              owner resend of a user-bound invitation
 * 409 invitation_state_changed                               invitee accept/decline lost a race or hit a concurrency failure
 * 410 invitation_expired | _revoked | _declined | _already_used   invitee side only (terminal states)
 * 429 username_throttled (Retry-After)                       owner create by username (shared with username claim/change)
 * 429 pending_limit_reached (no Retry-After)                 owner create
 * 429 hourly_limit_reached (Retry-After)                     owner create, resend
 * 429 resend_cooldown (Retry-After)                          owner resend
 * 429 verification_throttled (Retry-After)                   invitee endpoints, local throttle before Supabase
 * </pre>
 * Retry-After is always whole seconds, at least 1, derived from the database clock (limits) or the throttle's
 * own window (verification_throttled).
 */
@RestController
@RequestMapping("/api/v1/trips/{tripId}/invitations")
public class InvitationController {

    private final InvitationService service;

    public InvitationController(InvitationService service) {
        this.service = service;
    }

    /**
     * The body is read as raw bytes (at most {@link InvitationEmails#MAX_BODY_BYTES} + 1 are consumed) and
     * parsed by the service AFTER authorization. It is deliberately not a {@code @RequestBody}: Spring MVC logs
     * the converted value at DEBUG, which would put the invitee's email or username in the log.
     */
    @PostMapping
    public ResponseEntity<InvitationResponse> create(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) throws IOException {
        UUID trip = PathIds.tripId(tripId);
        byte[] body = request.getInputStream().readNBytes(InvitationEmails.MAX_BODY_BYTES + 1);
        Invitation created = service.create(jwt, trip, body);
        return ResponseEntity.created(URI.create("/api/v1/trips/" + trip + "/invitations/" + created.id()))
                .body(InvitationResponse.from(created));
    }

    @GetMapping
    public InvitationListResponse list(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @RequestParam(required = false) String status) {
        return InvitationListResponse.from(service.list(jwt, PathIds.tripId(tripId), status));
    }

    @PostMapping("/{invitationId}/resend")
    public InvitationResponse resend(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String invitationId) {
        UUID trip = PathIds.tripId(tripId);
        UUID invitation = PathIds.invitationId(invitationId);
        return InvitationResponse.from(service.resend(jwt, trip, invitation));
    }

    @DeleteMapping("/{invitationId}")
    public ResponseEntity<Void> revoke(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String invitationId) {
        UUID trip = PathIds.tripId(tripId);
        UUID invitation = PathIds.invitationId(invitationId);
        service.revoke(jwt, trip, invitation);
        return ResponseEntity.noContent().build();
    }
}
