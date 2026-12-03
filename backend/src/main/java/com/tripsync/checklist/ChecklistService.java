package com.tripsync.checklist;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripChecklists;
import com.tripsync.trip.TripFinances;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * The checklists of a trip. Every current member reads and changes them; deleting a whole checklist is for the
 * current owner and for its creator while a member. A non-member and a missing trip get the same 404 before the body
 * or anything of the trip is looked at.
 *
 * <p>Writes follow the itinerary's: membership checked without a lock, body parsed, then one READ COMMITTED
 * transaction that takes the trip lock through {@link TripParticipation#lockAsMember} and only then reads or writes.
 * So they are serialised with each other and with removal, leaving, ownership transfer and deletion: the version
 * compared, the limit counted, the order checked and the assignee's membership are those that hold at commit.
 */
@Service
public class ChecklistService {

    static final int MAX_CHECKLISTS = 20;
    static final int MAX_ITEMS_PER_CHECKLIST = 100;
    static final int MAX_ITEMS_PER_TRIP = 500;
    static final int MAX_INITIAL_ITEMS = 50;
    static final int MAX_CHECKLIST_TITLE = 100;
    static final int MAX_ITEM_TITLE = 200;

    private final TripParticipation participation;
    private final TripChecklists members;
    private final ChecklistRepository checklists;
    private final ChecklistItemRepository items;
    private final ObjectMapper json;
    private final TransactionTemplate writes;
    private final TripChanges changes;
    private final TransactionTemplate snapshot;

    ChecklistService(TripParticipation participation, TripChecklists members, ChecklistRepository checklists,
            ChecklistItemRepository items, ObjectMapper json, PlatformTransactionManager transactions,
            TripChanges changes) {
        this.participation = participation;
        this.members = members;
        this.checklists = checklists;
        this.items = items;
        this.json = json;
        this.changes = changes;
        this.writes = new TransactionTemplate(transactions);
        this.writes.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        this.snapshot = new TransactionTemplate(transactions);
        this.snapshot.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        this.snapshot.setReadOnly(true);
    }

    /** Every checklist with its items, all from one snapshot with the caller's membership. */
    List<ChecklistResponses.Checklist> list(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        return snapshot.execute(status -> {
            boolean owner = members.isOwner(caller, tripId);
            List<Checklist> all = checklists.findByTrip(tripId);
            Map<UUID, List<ChecklistItem>> byList = items.findByTrip(tripId).stream()
                    .collect(Collectors.groupingBy(ChecklistItem::getChecklistId));
            return all.stream()
                    .map(c -> response(c, owner || c.getCreatedBy().equals(caller),
                            byList.getOrDefault(c.getId(), List.of())))
                    .toList();
        });
    }

    /** A checklist and its first items (a template's, chosen by the app), all or nothing. */
    ChecklistResponses.Checklist create(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = member(jwt, tripId);
        ChecklistRequests.NewChecklist request = ChecklistRequests.newChecklist(json, body);
        return writes.execute(status -> {
            participation.lockAsMember(caller, tripId);
            if (checklists.countByTrip(tripId) >= MAX_CHECKLISTS) {
                throw ChecklistProblems.checklistLimit();
            }
            if (items.countByTrip(tripId) + request.itemTitles().size() > MAX_ITEMS_PER_TRIP) {
                throw ChecklistProblems.itemLimit();
            }
            Checklist saved = checklists.save(
                    new Checklist(tripId, caller, request.title(), checklists.nextPosition(tripId)));
            for (int position = 0; position < request.itemTitles().size(); position++) {
                items.save(new ChecklistItem(tripId, saved.getId(), caller, request.itemTitles().get(position), null,
                        position));
            }
            changes.changed(tripId, TripArea.CHECKLISTS);
            return response(saved, true, items.findByChecklist(tripId, saved.getId()));
        });
    }

    ChecklistResponses.Checklist rename(Jwt jwt, UUID tripId, UUID checklistId, byte[] body) {
        UUID caller = member(jwt, tripId);
        ChecklistRequests.Rename request = ChecklistRequests.rename(json, body);
        return writes.execute(status -> {
            participation.lockAsMember(caller, tripId);
            Checklist current = checklist(tripId, checklistId);
            if (current.getVersion() != request.version()) {
                throw ChecklistProblems.checklistChanged();
            }
            if (!current.getTitle().equals(request.title())) {
                if (checklists.rename(tripId, checklistId, request.version(), request.title()) != 1) {
                    throw ChecklistProblems.checklistChanged(); // cannot happen under the lock; never overwrite
                }
                current = checklist(tripId, checklistId);
                changes.changed(tripId, TripArea.CHECKLISTS);
            }
            boolean mayDelete = members.isOwner(caller, tripId) || current.getCreatedBy().equals(caller);
            return response(current, mayDelete, items.findByChecklist(tripId, checklistId));
        });
    }

    /** Deleting wins over a concurrent edit, which then finds nothing. Who may is decided under the lock. */
    void delete(Jwt jwt, UUID tripId, UUID checklistId) {
        UUID caller = member(jwt, tripId);
        writes.executeWithoutResult(status -> {
            participation.lockAsMember(caller, tripId);
            Checklist current = checklist(tripId, checklistId);
            if (!current.getCreatedBy().equals(caller) && !members.isOwner(caller, tripId)) {
                throw TripFinances.forbidden();
            }
            if (checklists.delete(tripId, checklistId) != 1) {
                throw ChecklistProblems.checklistNotFound(); // cannot happen under the lock
            }
            changes.changed(tripId, TripArea.CHECKLISTS);
        });
    }

    /** The ids must be exactly the trip's checklists, or nothing is written. Only positions change. */
    void reorder(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = member(jwt, tripId);
        List<UUID> wanted = ChecklistRequests.order(json, body, "checklistIds", MAX_CHECKLISTS);
        writes.executeWithoutResult(status -> {
            participation.lockAsMember(caller, tripId);
            List<UUID> current = checklists.ids(tripId);
            if (!sameIds(current, wanted)) {
                throw ChecklistProblems.checklistsChanged();
            }
            if (!current.equals(wanted)) {
                for (int position = 0; position < wanted.size(); position++) {
                    checklists.setPosition(tripId, wanted.get(position), position);
                }
                changes.changed(tripId, TripArea.CHECKLISTS);
            }
        });
    }

    ChecklistResponses.Item addItem(Jwt jwt, UUID tripId, UUID checklistId, byte[] body) {
        UUID caller = member(jwt, tripId);
        ChecklistRequests.NewItem request = ChecklistRequests.newItem(json, body);
        return writes.execute(status -> {
            participation.lockAsMember(caller, tripId);
            checklist(tripId, checklistId);
            requireAssignable(tripId, request.assigneeId());
            if (items.countByChecklist(tripId, checklistId) >= MAX_ITEMS_PER_CHECKLIST
                    || items.countByTrip(tripId) >= MAX_ITEMS_PER_TRIP) {
                throw ChecklistProblems.itemLimit();
            }
            ChecklistItem saved = items.save(new ChecklistItem(tripId, checklistId, caller, request.title(),
                    request.assigneeId(), items.nextPosition(tripId, checklistId)));
            changes.changed(tripId, TripArea.CHECKLISTS);
            return ChecklistResponses.Item.of(item(tripId, checklistId, saved.getId()));
        });
    }

    /**
     * Title and assignee. In this order: the checklist and the item must be there (404), the version sent must be
     * the item's (409, also for a change that changes nothing), and an assignee must be a current member (409).
     * Completion and position are not touched.
     */
    ChecklistResponses.Item updateItem(Jwt jwt, UUID tripId, UUID checklistId, UUID itemId, byte[] body) {
        UUID caller = member(jwt, tripId);
        ChecklistRequests.ItemChange request = ChecklistRequests.itemChange(json, body);
        return writes.execute(status -> {
            participation.lockAsMember(caller, tripId);
            checklist(tripId, checklistId);
            ChecklistItem current = item(tripId, checklistId, itemId);
            if (current.getVersion() != request.version()) {
                throw ChecklistProblems.itemChanged();
            }
            String title = request.title() == null ? current.getTitle() : request.title();
            UUID assignee = request.assigns() ? request.assigneeId() : current.getAssigneeId();
            if (request.assigns()) {
                requireAssignable(tripId, assignee);
            }
            if (title.equals(current.getTitle()) && Objects.equals(assignee, current.getAssigneeId())) {
                return ChecklistResponses.Item.of(current);
            }
            if (items.updateContent(tripId, checklistId, itemId, request.version(), title, assignee) != 1) {
                throw ChecklistProblems.itemChanged(); // cannot happen under the lock; never overwrite
            }
            changes.changed(tripId, TripArea.CHECKLISTS);
            return ChecklistResponses.Item.of(item(tripId, checklistId, itemId));
        });
    }

    /** Sets, never toggles, and has no version: repeating it changes nothing, and the last of two wins. */
    ChecklistResponses.Item complete(Jwt jwt, UUID tripId, UUID checklistId, UUID itemId, byte[] body) {
        UUID caller = member(jwt, tripId);
        boolean completed = ChecklistRequests.completion(json, body);
        return writes.execute(status -> {
            participation.lockAsMember(caller, tripId);
            checklist(tripId, checklistId);
            item(tripId, checklistId, itemId);
            if (items.setCompletion(tripId, checklistId, itemId, completed, caller) == 1) {
                changes.changed(tripId, TripArea.CHECKLISTS);
            }
            return ChecklistResponses.Item.of(item(tripId, checklistId, itemId));
        });
    }

    void deleteItem(Jwt jwt, UUID tripId, UUID checklistId, UUID itemId) {
        UUID caller = member(jwt, tripId);
        writes.executeWithoutResult(status -> {
            participation.lockAsMember(caller, tripId);
            checklist(tripId, checklistId);
            if (items.delete(tripId, checklistId, itemId) != 1) {
                throw ChecklistProblems.itemNotFound();
            }
            changes.changed(tripId, TripArea.CHECKLISTS);
        });
    }

    /** The ids must be exactly the checklist's items, completed ones included, or nothing is written. */
    void reorderItems(Jwt jwt, UUID tripId, UUID checklistId, byte[] body) {
        UUID caller = member(jwt, tripId);
        List<UUID> wanted = ChecklistRequests.order(json, body, "itemIds", MAX_ITEMS_PER_CHECKLIST);
        writes.executeWithoutResult(status -> {
            participation.lockAsMember(caller, tripId);
            checklist(tripId, checklistId);
            List<UUID> current = items.ids(tripId, checklistId);
            if (!sameIds(current, wanted)) {
                throw ChecklistProblems.itemsChanged();
            }
            if (!current.equals(wanted)) {
                for (int position = 0; position < wanted.size(); position++) {
                    items.setPosition(tripId, checklistId, wanted.get(position), position);
                }
                changes.changed(tripId, TripArea.CHECKLISTS);
            }
        });
    }

    private UUID member(Jwt jwt, UUID tripId) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        return caller;
    }

    private Checklist checklist(UUID tripId, UUID checklistId) {
        return checklists.find(tripId, checklistId).orElseThrow(ChecklistProblems::checklistNotFound);
    }

    private ChecklistItem item(UUID tripId, UUID checklistId, UUID itemId) {
        return items.find(tripId, checklistId, itemId).orElseThrow(ChecklistProblems::itemNotFound);
    }

    /** Nobody, or a member now. An unknown account and one of another trip are the same refusal. */
    private void requireAssignable(UUID tripId, UUID assigneeId) {
        if (assigneeId != null && !members.isMember(assigneeId, tripId)) {
            throw ChecklistProblems.assigneeNotMember();
        }
    }

    /** Neither list repeats an id, so equal sizes and containment mean the same set. */
    private static boolean sameIds(List<UUID> current, List<UUID> wanted) {
        return current.size() == wanted.size() && new HashSet<>(current).containsAll(wanted);
    }

    private static ChecklistResponses.Checklist response(Checklist checklist, boolean mayDelete,
            List<ChecklistItem> items) {
        return new ChecklistResponses.Checklist(checklist.getId(), checklist.getTitle(), checklist.getVersion(),
                mayDelete, items.stream().map(ChecklistResponses.Item::of).toList());
    }
}
