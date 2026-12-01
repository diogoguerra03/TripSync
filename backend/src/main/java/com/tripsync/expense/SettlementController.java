package com.tripsync.expense;

import com.tripsync.trip.PathIds;
import jakarta.servlet.http.HttpServletRequest;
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
import org.springframework.web.bind.annotation.RestController;

/**
 * Payments made outside the application (see {@link SettlementService} for who may do what). Nothing is paid here.
 *
 * <pre>
 * GET    /api/v1/trips/{tripId}/settlements                 200 {items}: all live ones (at most 1000)
 * POST   /api/v1/trips/{tripId}/settlements                 201 + Location, or 200 for a replay. body: clientKey,
 *                                                           currency, fromParticipantId, toParticipantId,
 *                                                           amountMinor, date, note (optional),
 *                                                           confirmedSimilarIds (optional) | 409 similar_settlement
 * POST   /api/v1/trips/{tripId}/settlements/cancellations   {clientKey}, as for expenses
 * DELETE /api/v1/trips/{tripId}/settlements/{settlementId}  204
 * </pre>
 *
 * Errors as for expenses, with settlement_not_found and settlement_limit_reached.
 */
@RestController
@RequestMapping("/api/v1/trips/{tripId}/settlements")
public class SettlementController {

    private final SettlementService service;
    private final CancellationService cancellations;

    public SettlementController(SettlementService service, CancellationService cancellations) {
        this.service = service;
        this.cancellations = cancellations;
    }

    /** Settles a creation of unknown outcome; see {@link CancellationService}. */
    @PostMapping("/cancellations")
    CancellationResponse cancel(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        return cancellations.cancel(jwt, PathIds.tripId(tripId), CreationKind.SETTLEMENT, ExpenseRequests.body(request));
    }

    @GetMapping
    SettlementResponse.Items list(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId) {
        return new SettlementResponse.Items(service.list(jwt, PathIds.tripId(tripId)));
    }

    @PostMapping
    ResponseEntity<SettlementResponse> create(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        SettlementService.Created created = service.create(jwt, trip, ExpenseRequests.body(request));
        if (!created.created()) {
            return ResponseEntity.ok(created.settlement());
        }
        return ResponseEntity
                .created(URI.create("/api/v1/trips/" + trip + "/settlements/" + created.settlement().id()))
                .body(created.settlement());
    }

    @DeleteMapping("/{settlementId}")
    ResponseEntity<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String settlementId) {
        service.delete(jwt, PathIds.tripId(tripId), PathIds.settlementId(settlementId));
        return ResponseEntity.noContent().build();
    }
}
