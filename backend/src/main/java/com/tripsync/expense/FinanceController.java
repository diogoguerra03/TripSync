package com.tripsync.expense;

import com.tripsync.trip.PathIds;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The money of a trip.
 *
 * <pre>
 * GET  /api/v1/trips/{tripId}/finance                       200 summary (any member), settlements counted
 * PUT  /api/v1/trips/{tripId}/finance/settings              200 summary (owner). body {currency, budgetMinor|null},
 *                                                           expected: {currency, budgetMinor|null}}, all
 *                                                           required | 409 settings_changed, currency_locked
 * POST /api/v1/trips/{tripId}/finance/participants/prepare  200 {items} (any member). no body
 *                                                           | 409 participant_limit_reached
 * </pre>
 *
 * Every route: 404 "Trip not found." for a missing trip and for a non-member alike. Bodies are read as bytes (at
 * most 32 KiB) and parsed by the service after authorization; Content-Type is not checked.
 */
@RestController
@RequestMapping("/api/v1/trips/{tripId}/finance")
public class FinanceController {

    private final FinanceService service;

    public FinanceController(FinanceService service) {
        this.service = service;
    }

    @GetMapping
    FinanceResponses.Summary summary(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId) {
        return service.summary(jwt, PathIds.tripId(tripId));
    }

    @PutMapping("/settings")
    FinanceResponses.Summary settings(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        return service.changeSettings(jwt, PathIds.tripId(tripId), ExpenseRequests.body(request));
    }

    @PostMapping("/participants/prepare")
    FinanceResponses.Prepared prepare(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId) {
        return service.prepare(jwt, PathIds.tripId(tripId));
    }
}
