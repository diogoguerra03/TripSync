package com.tripsync.trip;

import java.util.Objects;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Members of a trip. Who the caller is comes only from the JWT subject; every authorization decision is
 * made by {@link TripMemberService}. A non-member gets the same 404 as for a missing trip on every route.
 *
 * <pre>
 * GET    /api/v1/trips/{id}/members          200 { "items": [ { userId, displayName, role, joinedAt } ] }
 *                                            OWNER first, then joinedAt, then userId; at most 50, no
 *                                            pagination yet; never an email. 404 for a non-member.
 * DELETE /api/v1/trips/{id}/members/{userId} OWNER only; 204 no body | 403 caller is a MEMBER | 404 trip
 *                                            missing or caller not a member, or target not a member
 *                                            ("Member not found.") | 409 target is the OWNER (also the
 *                                            owner removing themself) | 400 bad id
 * POST   /api/v1/trips/{id}/leave            a MEMBER leaves; 204 no body | 404 not (or no longer) a member
 *                                            | 409 the OWNER cannot leave | 400 bad id
 * POST   /api/v1/trips/{id}/ownership        body { "userId": "..." }. OWNER only: that MEMBER becomes the
 *                                            OWNER and the caller a MEMBER; 204 no body (the client reads the
 *                                            trip and members again) | 403 caller is not (or no longer) the
 *                                            OWNER | 404 trip missing or caller not a member, or target not a
 *                                            member (code member_not_found) | 409 target is already the OWNER
 *                                            (code target_already_owner) | 400 bad id or body
 * </pre>
 *
 * Removing and leaving are each one transaction under the trip lock that also voids the invitations the account could otherwise use to
 * come back (see {@link TripMemberService}). Leaving takes nothing but the session: who leaves is the JWT subject.
 *
 * Ids are parsed strictly (canonical 8-4-4-4-12 UUID) and a bad one is a generic 400 that does not echo it.
 */
@RestController
@RequestMapping("/api/v1/trips/{id}")
public class TripMemberController {

    private final TripMemberService service;

    public TripMemberController(TripMemberService service) {
        this.service = service;
    }

    @GetMapping("/members")
    public MemberListResponse list(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        return MemberListResponse.from(service.list(jwt, PathIds.tripId(id)));
    }

    @DeleteMapping("/members/{userId}")
    public ResponseEntity<Void> remove(
            @AuthenticationPrincipal Jwt jwt, @PathVariable String id, @PathVariable String userId) {
        UUID tripId = PathIds.tripId(id);
        UUID target = PathIds.userId(userId);
        service.remove(jwt, tripId, target);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/ownership")
    public ResponseEntity<Void> transferOwnership(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
            @RequestBody TransferOwnershipRequest request) {
        UUID tripId = PathIds.tripId(id);
        UUID target = PathIds.userId(Objects.requireNonNullElse(request.userId(), ""));
        service.transferOwnership(jwt, tripId, target);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/leave")
    public ResponseEntity<Void> leave(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        service.leave(jwt, PathIds.tripId(id));
        return ResponseEntity.noContent().build();
    }
}
