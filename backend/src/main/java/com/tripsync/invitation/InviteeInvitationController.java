package com.tripsync.invitation;

import com.tripsync.trip.PathIds;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The invitee's own invitations. Every endpoint needs a valid JWT (401 from the security chain) AND an email that
 * Supabase confirms for it (see {@link InviteeInvitationService}); an invitation is only reachable through the
 * verified email OR the immutable user id it is bound to, so another account's id is exactly as 404 as an unknown one.
 * A malformed id is a generic 400
 * (parsed before verification: no secret is involved). Request bodies are ignored.
 *
 * <pre>
 * GET  /api/v1/invitations
 *      200 { items: [InviteeInvitationResponse] }  PENDING and unexpired only, newest first (createdAt, id), at most 100
 * GET  /api/v1/invitations/{invitationId}
 *      200 InviteeInvitationResponse (any status; the effective status, PENDING past expiry shows EXPIRED) | 404
 * POST /api/v1/invitations/{invitationId}/accept
 *      200 { tripId, role }  (idempotent for the account that accepted while still a member)
 *      404 | 409 code trip_full | invitation_state_changed
 *      410 code invitation_expired | invitation_revoked | invitation_declined | invitation_already_used
 * POST /api/v1/invitations/{invitationId}/decline
 *      204 (also when already declined) | 404 | 410 code invitation_expired | invitation_revoked | invitation_already_used
 * every endpoint: 400 bad id | 401 | 403 email not verified | 502 verification answer not trusted
 *      | 503 verification unavailable (not configured, timeout, 5xx)
 * InviteeInvitationResponse: { id, status, createdAt, expiresAt, trip { name, destinationCity, destinationCountry,
 *      startDate, endDate }, invitedBy { displayName } }
 *      status REVOKED (GET {id} only; the list is PENDING only): the private preview is hidden, the body is just
 *      { id, status: "REVOKED", createdAt, expiresAt } and the keys "trip" and "invitedBy" are OMITTED. Clients
 *      must treat trip/invitedBy as optional. PENDING/ACCEPTED/DECLINED/EXPIRED keep trip and invitedBy, except
 *      that they are omitted, for any status, once the caller has left or been removed after its creation.
 * </pre>
 */
@RestController
@RequestMapping("/api/v1/invitations")
public class InviteeInvitationController {

    private final InviteeInvitationService service;

    public InviteeInvitationController(InviteeInvitationService service) {
        this.service = service;
    }

    @GetMapping
    public InviteeInvitationListResponse list(@AuthenticationPrincipal Jwt jwt) {
        return InviteeInvitationListResponse.from(service.list(jwt));
    }

    @GetMapping("/{invitationId}")
    public InviteeInvitationResponse get(@AuthenticationPrincipal Jwt jwt, @PathVariable String invitationId) {
        UUID id = PathIds.invitationId(invitationId);
        return InviteeInvitationResponse.from(service.get(jwt, id));
    }

    @PostMapping("/{invitationId}/accept")
    public AcceptInvitationResponse accept(@AuthenticationPrincipal Jwt jwt, @PathVariable String invitationId) {
        return service.accept(jwt, PathIds.invitationId(invitationId));
    }

    @PostMapping("/{invitationId}/decline")
    public ResponseEntity<Void> decline(@AuthenticationPrincipal Jwt jwt, @PathVariable String invitationId) {
        service.decline(jwt, PathIds.invitationId(invitationId));
        return ResponseEntity.noContent().build();
    }
}
