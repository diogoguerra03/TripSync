package com.tripsync.planning;

import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;

/** The table suggestion_applications (V19). Only under the trip lock, in the transaction that creates the activities. */
class SuggestionApplicationStore {

    /** Longer than any proposal can be valid ({@link ProposalProperties#MAX_TTL}), so a removed row frees nothing. */
    static final int KEPT_DAYS = 7;

    record Applied(UUID proposalId, String requestHash, String activityIds) {
    }

    private final JdbcTemplate jdbc;

    SuggestionApplicationStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    Optional<Applied> byKey(UUID tripId, UUID userId, UUID key) {
        return jdbc.query("SELECT proposal_id, request_hash, activity_ids FROM suggestion_applications "
                + "WHERE trip_id = ? AND user_id = ? AND idempotency_key = ?",
                (row, n) -> new Applied(row.getObject(1, UUID.class), row.getString(2), row.getString(3)),
                tripId, userId, key).stream().findFirst();
    }

    boolean applied(UUID proposalId) {
        return !jdbc.queryForList("SELECT 1 FROM suggestion_applications WHERE proposal_id = ?", proposalId).isEmpty();
    }

    void record(UUID tripId, UUID userId, UUID key, Applied applied) {
        jdbc.update("INSERT INTO suggestion_applications (proposal_id, trip_id, user_id, idempotency_key, "
                + "request_hash, activity_ids) VALUES (?, ?, ?, ?, ?, ?)", applied.proposalId(), tripId, userId, key,
                applied.requestHash(), applied.activityIds());
        jdbc.update("DELETE FROM suggestion_applications WHERE trip_id = ? "
                + "AND applied_at < clock_timestamp() - make_interval(days => ?)", tripId, KEPT_DAYS);
    }
}
