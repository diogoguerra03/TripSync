package com.tripsync.checklist;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** What the checklist routes answer. Titles reach no log. */
public final class ChecklistResponses {

    private ChecklistResponses() {
    }

    public record Items(List<Checklist> items) {
        @Override
        public String toString() {
            return "ChecklistItems[redacted]";
        }
    }

    /** {@code canDelete} is what the caller could do when this was read: the deletion checks again. */
    public record Checklist(UUID id, String title, int version, boolean canDelete, List<Item> items) {
        @Override
        public String toString() {
            return "Checklist[redacted]";
        }
    }

    public record Item(UUID id, String title, UUID assigneeUserId, boolean completed, Instant completedAt,
            int version) {
        static Item of(ChecklistItem item) {
            return new Item(item.getId(), item.getTitle(), item.getAssigneeId(), item.getCompletedAt() != null,
                    item.getCompletedAt(), item.getVersion());
        }

        @Override
        public String toString() {
            return "Item[redacted]";
        }
    }
}
