package com.tripsync.snapshot;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * The only code that reads and writes the snapshot tables (V17). Plain JDBC, so that the same code serves the
 * application's reads and the snapshot command's writes.
 *
 * <p><b>Activation is one transaction</b>: take the destination's advisory lock (a second refresh of the same destination
 * that reaches this point while another is activating fails at once with {@code LOCKED}; both may already have made their
 * one request, so the operator should not run two refreshes of one destination at once), read the active snapshot's size, check the answer against it, delete
 * the old PREVIOUS, demote the ACTIVE to PREVIOUS and insert the new ACTIVE with its places. Any failure, including a
 * refused answer, rolls everything back: nothing was changed and the active snapshot is still what it was. The partial
 * unique indexes of V17 make two ACTIVE snapshots of one destination impossible even without the lock.
 */
public class JdbcSnapshotStore implements SnapshotStore {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    static final String LOCK_NAMESPACE = "tripsync.destination_snapshots";

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;

    public JdbcSnapshotStore(DataSource dataSource) {
        this.jdbc = new JdbcTemplate(dataSource);
        this.jdbc.setQueryTimeout(10); // seconds: a slow database is a snapshot that is not used, never a hung request
        this.transaction = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
    }

    @Override
    public SnapshotMeta activate(Draft draft) {
        return activate(draft, false);
    }

    @Override
    public SnapshotMeta activateIfNewer(Draft draft) {
        return activate(draft, true);
    }

    private SnapshotMeta activate(Draft draft, boolean onlyIfNewer) {
        return transaction.execute(status -> {
            Boolean locked = jdbc.queryForObject("SELECT pg_try_advisory_xact_lock(hashtext(?), hashtext(?))", Boolean.class,
                    LOCK_NAMESPACE, draft.destinationKey());
            if (!Boolean.TRUE.equals(locked)) {
                throw new SnapshotException("LOCKED");
            }
            Optional<SnapshotMeta> current = active(draft.destinationKey());
            // A damaged active snapshot is deleted, not demoted: the good PREVIOUS copy is kept, and its size is what the
            // new answer is compared with.
            boolean damaged = current.isPresent() && !intact(current.get());
            // Damaged or not, the snapshot of a place far away is only replaced when that was asked.
            boolean otherLocation = current.isPresent() && !near(current.get(), draft);
            if (otherLocation && !draft.replaceLocation()) {
                throw new SnapshotException("OTHER_LOCATION_SAME_NAME");
            }
            // An import carries an old fetch time: it never replaces what was fetched later.
            if (onlyIfNewer && current.isPresent() && !damaged && !otherLocation
                    && current.get().fetchedAt().getEpochSecond() > draft.fetchedAt().getEpochSecond()) {
                throw new SnapshotException("OLDER_THAN_ACTIVE");
            }
            // A damaged snapshot's size is not trusted: the intact PREVIOUS copy of this same place is the measure, if any.
            int activeCount = current.isEmpty() || otherLocation ? 0
                    : !damaged ? current.get().placeCount()
                    : previous(draft.destinationKey()).filter(p -> near(p, draft) && intact(p))
                            .map(SnapshotMeta::placeCount).orElse(0);
            SnapshotRules.Verdict verdict = SnapshotRules.check(draft.parsed(), activeCount, draft.queryLimit(),
                    draft.centreLatitude(), draft.centreLongitude(), draft.radiusMeters());
            if (!verdict.accepted()) {
                throw new SnapshotException("REJECTED:" + String.join(",", verdict.reasons()));
            }
            String checksum = SnapshotMeta.checksum(draft.destinationKey(), draft.centreLatitude(), draft.centreLongitude(),
                    draft.radiusMeters(), draft.queryVersion(), draft.classPolicyVersion(), draft.languages(),
                    draft.fetchedAt(), draft.parsed().places());
            if (damaged) {
                jdbc.update("DELETE FROM destination_snapshots WHERE destination_key = ? AND status = 'ACTIVE'",
                        draft.destinationKey());
            } else {
                jdbc.update("DELETE FROM destination_snapshots WHERE destination_key = ? AND status = 'PREVIOUS'",
                        draft.destinationKey());
                jdbc.update("UPDATE destination_snapshots SET status = 'PREVIOUS' WHERE destination_key = ? "
                        + "AND status = 'ACTIVE'", draft.destinationKey());
            }
            UUID id = jdbc.queryForObject("INSERT INTO destination_snapshots (destination_key, source, status, centre_latitude, "
                    + "centre_longitude, radius_meters, query_version, class_policy_version, languages, endpoint_host, "
                    + "fetched_at, place_count, rejected_count, checksum, licence, attribution) "
                    + "VALUES (?, 'WIKIDATA', 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CC0-1.0', ?) RETURNING id",
                    UUID.class, draft.destinationKey(), draft.centreLatitude(), draft.centreLongitude(),
                    draft.radiusMeters(), draft.queryVersion(), draft.classPolicyVersion(),
                    String.join(",", draft.languages()), draft.endpointHost(), Timestamp.from(draft.fetchedAt()),
                    draft.parsed().places().size(), draft.rejectedCount(), checksum, draft.attribution());
            List<Object[]> rows = new ArrayList<>();
            for (SnapshotPlace p : draft.parsed().places()) {
                rows.add(new Object[] {id, p.qid(), p.latitude(), p.longitude(), p.kind().name(), p.sitelinks(),
                        p.heritage(), p.unesco(), JSON.writeValueAsString(p.labels()), p.alsoLandmark()});
            }
            jdbc.batchUpdate("INSERT INTO snapshot_places (snapshot_id, qid, latitude, longitude, kind, sitelinks, heritage, "
                    + "unesco, labels, also_landmark) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)", rows);
            return meta(id).orElseThrow();
        });
    }

    private static boolean near(SnapshotMeta meta, Draft draft) {
        return JdbcLandmarkSnapshots.distance(meta.centreLatitude(), meta.centreLongitude(), draft.centreLatitude(),
                draft.centreLongitude()) <= draft.sameLocationMeters();
    }

    @Override
    public Optional<SnapshotMeta> active(String destinationKey) {
        return one("destination_key = ? AND status = 'ACTIVE'", destinationKey);
    }

    @Override
    public Optional<SnapshotMeta> previous(String destinationKey) {
        return one("destination_key = ? AND status = 'PREVIOUS'", destinationKey);
    }

    private Optional<SnapshotMeta> meta(UUID id) {
        return one("id = ?", id);
    }

    private Optional<SnapshotMeta> one(String where, Object argument) {
        List<SnapshotMeta> found = jdbc.query("SELECT id, destination_key, status, centre_latitude, centre_longitude, "
                + "radius_meters, query_version, class_policy_version, languages, endpoint_host, fetched_at, activated_at, "
                + "place_count, rejected_count, checksum FROM destination_snapshots WHERE " + where, (rs, i) -> new SnapshotMeta(
                rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3), rs.getDouble(4), rs.getDouble(5), rs.getInt(6),
                rs.getString(7), rs.getString(8), Arrays.asList(rs.getString(9).split(",")), rs.getString(10),
                rs.getTimestamp(11).toInstant(), rs.getTimestamp(12).toInstant(), rs.getInt(13), rs.getInt(14),
                rs.getString(15)), argument);
        return found.isEmpty() ? Optional.empty() : Optional.of(found.get(0));
    }

    @Override
    public List<SnapshotPlace> places(UUID snapshotId, int max) {
        return jdbc.query("SELECT qid, latitude, longitude, kind, sitelinks, heritage, unesco, labels::text, also_landmark "
                + "FROM snapshot_places "
                + "WHERE snapshot_id = ? ORDER BY substring(qid from 2)::bigint LIMIT ?", (rs, i) -> {
            @SuppressWarnings("unchecked")
            Map<String, String> labels = JSON.readValue(rs.getString(8), Map.class);
            if (!labels.entrySet().stream().allMatch(e -> (Object) e.getValue() instanceof String)) {
                throw new IllegalArgumentException("A label that is not text");
            }
            return new SnapshotPlace(rs.getString(1), rs.getDouble(2), rs.getDouble(3),
                    SnapshotPlace.Kind.valueOf(rs.getString(4)), rs.getInt(5), rs.getBoolean(6), rs.getBoolean(7), labels,
                    rs.getBoolean(9));
        }, snapshotId, max);
    }
}
