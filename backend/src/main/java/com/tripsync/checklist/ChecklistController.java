package com.tripsync.checklist;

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
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The checklists of a trip (see {@link ChecklistService} for who may do what).
 *
 * <pre>
 * Under /api/v1/trips/{tripId}/checklists
 * GET    (root)                               200 {items: [checklist]}
 * POST   (root)                               201. {title, items?: [{title}] (at most 50)}
 * PATCH  /{listId}                            200. {version, title}
 * DELETE /{listId}                            204 (owner or creator)
 * PUT    /order                               204. {checklistIds}
 * POST   /{listId}/items                      201. {title, assigneeUserId?}
 * PATCH  /{listId}/items/{itemId}             200. {version, title?, assigneeUserId?} (null unassigns)
 * PUT    /{listId}/items/{itemId}/completion  200. {completed}
 * DELETE /{listId}/items/{itemId}             204
 * PUT    /{listId}/items/order                204. {itemIds}
 * </pre>
 *
 * Every route: 404 "Trip not found." for a missing trip and for a non-member alike; 400 for a bad id, a malformed or
 * oversized (32 KiB) body or invalid values.
 */
@RestController
@RequestMapping("/api/v1/trips/{tripId}/checklists")
public class ChecklistController {

    private final ChecklistService service;

    public ChecklistController(ChecklistService service) {
        this.service = service;
    }

    @GetMapping
    ChecklistResponses.Items list(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId) {
        return new ChecklistResponses.Items(service.list(jwt, PathIds.tripId(tripId)));
    }

    @PostMapping
    ResponseEntity<ChecklistResponses.Checklist> create(@AuthenticationPrincipal Jwt jwt,
            @PathVariable String tripId, HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        ChecklistResponses.Checklist created = service.create(jwt, trip, body(request));
        return ResponseEntity.created(URI.create("/api/v1/trips/" + trip + "/checklists/" + created.id()))
                .body(created);
    }

    @PatchMapping("/{listId}")
    ChecklistResponses.Checklist rename(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String listId, HttpServletRequest request) {
        return service.rename(jwt, PathIds.tripId(tripId), PathIds.checklistId(listId), body(request));
    }

    @DeleteMapping("/{listId}")
    ResponseEntity<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String listId) {
        service.delete(jwt, PathIds.tripId(tripId), PathIds.checklistId(listId));
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/order")
    ResponseEntity<Void> reorder(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            HttpServletRequest request) {
        service.reorder(jwt, PathIds.tripId(tripId), body(request));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{listId}/items")
    ResponseEntity<ChecklistResponses.Item> addItem(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String listId, HttpServletRequest request) {
        UUID trip = PathIds.tripId(tripId);
        UUID list = PathIds.checklistId(listId);
        ChecklistResponses.Item added = service.addItem(jwt, trip, list, body(request));
        return ResponseEntity.created(
                URI.create("/api/v1/trips/" + trip + "/checklists/" + list + "/items/" + added.id())).body(added);
    }

    @PatchMapping("/{listId}/items/{itemId}")
    ChecklistResponses.Item updateItem(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String listId, @PathVariable String itemId, HttpServletRequest request) {
        return service.updateItem(jwt, PathIds.tripId(tripId), PathIds.checklistId(listId),
                PathIds.checklistItemId(itemId), body(request));
    }

    @PutMapping("/{listId}/items/{itemId}/completion")
    ChecklistResponses.Item complete(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String listId, @PathVariable String itemId, HttpServletRequest request) {
        return service.complete(jwt, PathIds.tripId(tripId), PathIds.checklistId(listId),
                PathIds.checklistItemId(itemId), body(request));
    }

    @DeleteMapping("/{listId}/items/{itemId}")
    ResponseEntity<Void> deleteItem(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String listId, @PathVariable String itemId) {
        service.deleteItem(jwt, PathIds.tripId(tripId), PathIds.checklistId(listId),
                PathIds.checklistItemId(itemId));
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/{listId}/items/order")
    ResponseEntity<Void> reorderItems(@AuthenticationPrincipal Jwt jwt, @PathVariable String tripId,
            @PathVariable String listId, HttpServletRequest request) {
        service.reorderItems(jwt, PathIds.tripId(tripId), PathIds.checklistId(listId), body(request));
        return ResponseEntity.noContent().build();
    }

    /** At most one byte over the limit is read; a body that cannot be read is a malformed one. */
    private static byte[] body(HttpServletRequest request) {
        try {
            return request.getInputStream().readNBytes(ChecklistRequests.MAX_BODY_BYTES + 1);
        } catch (IOException e) {
            throw ChecklistProblems.malformedBody();
        }
    }
}
