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
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The expenses of a trip (see {@link ExpenseService} for who may do what).
 *
 * <pre>
 * GET    /api/v1/trips/{tripId}/expenses              200 {items}: all live ones (at most 1000, no pagination)
 * POST   /api/v1/trips/{tripId}/expenses              201 + Location, or 200 for a replay. body: clientKey,
 *                                                     currency, description, category, amountMinor, date,
 *                                                     payerParticipantId, splitMethod, shares, notes
 * PUT    /api/v1/trips/{tripId}/expenses/{expenseId}  200. the whole expense (without clientKey) and "version"
 * DELETE /api/v1/trips/{tripId}/expenses/{expenseId}  204
 * POST   /api/v1/trips/{tripId}/expenses/cancellations  {clientKey} -> 200 {outcome: RECORDED|DELETED|CANCELLED,
 *                                                     id} | 409 cancellation_limit_reached
 * </pre>
 *
 * POST with a cancelled client key is 409 creation_cancelled.
 *
 * Every route: 404 "Trip not found." for a missing trip and for a non-member alike; 400 for a bad id, a malformed
 * or oversized (32 KiB) body or invalid values ({@code errors:[{field,message}]}).
 */
@RestController
@RequestMapping("/api/v1/trips/{tripId}/expenses")
public class ExpenseController {

    private final ExpenseService service;
    private final CancellationService cancellations;

    public ExpenseController(ExpenseService service, CancellationService cancellations) {
        this.service = service;
        this.cancellations = cancellations;
    }

    /** Settles a creation of unknown outcome; see {@link CancellationService}. */
    @PostMapping("/cancellations")
    CancellationResponse cancel(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        return cancellations.cancel(jwt, PathIds.tripId(tripId), CreationKind.EXPENSE, ExpenseRequests.body(request));
    }

    @GetMapping
    ExpenseResponse.Items list(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId) {
        return new ExpenseResponse.Items(service.list(jwt, PathIds.tripId(tripId)));
    }

    @PostMapping
    ResponseEntity<ExpenseResponse> create(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        ExpenseService.Created created = service.create(jwt, trip, ExpenseRequests.body(request));
        if (!created.created()) {
            return ResponseEntity.ok(created.expense());
        }
        return ResponseEntity.created(URI.create("/api/v1/trips/" + trip + "/expenses/" + created.expense().id()))
                .body(created.expense());
    }

    @PutMapping("/{expenseId}")
    ExpenseResponse update(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String expenseId, HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        UUID expense = PathIds.expenseId(expenseId);
        return service.update(jwt, trip, expense, ExpenseRequests.body(request));
    }

    @DeleteMapping("/{expenseId}")
    ResponseEntity<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String expenseId) {
        service.delete(jwt, PathIds.tripId(tripId), PathIds.expenseId(expenseId));
        return ResponseEntity.noContent().build();
    }
}
