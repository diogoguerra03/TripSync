-- Phase 12.3C.1G: Wikidata as a place source, and destination snapshots of structured Wikidata data.
--
-- 1. activities.location_source also accepts 'WIKIDATA'. place_id (512) holds a QID and place_attribution (300) holds
--    "Wikidata (CC0 1.0)". Existing rows keep 'GEOAPIFY' and stay valid; the constraint is replaced in one
--    transaction (DROP then ADD scans activities once while it is locked). Rollout order: deploy the application
--    (every instance) BEFORE any WIKIDATA location is saved. Older instances only ever write 'GEOAPIFY', but an
--    older instance that reads a WIKIDATA row does not know the value.
--
-- 2. destination_snapshots and snapshot_places hold ONLY structured data from Wikidata (CC0 1.0: QIDs,
--    coordinates, labels, a count of sitelinks and three flags). No Geoapify result and no Wikipedia text is ever
--    stored here; the Geoapify terms are silent on caching, so Geoapify candidates stay in memory per request.
--
--    One snapshot is one validated Wikidata query result for one destination. It is built, validated and activated
--    in ONE transaction by the snapshot command (never by a user request), so there is no half-built snapshot: a
--    failed or rejected refresh leaves no row and the active snapshot untouched. Status: ACTIVE (what requests
--    read: at most one per destination) and PREVIOUS (the one it replaced, kept as a copy for manual
--    recovery: nothing serves it and there is no rollback command yet; at most one per destination; anything older is
--    deleted at activation). Both limits are partial unique indexes, so even two
--    concurrent activations cannot leave two ACTIVE rows (the command also takes an advisory lock at activation, so a second refresh fails with LOCKED instead of waiting).
--
--    destination_key is the application's folded "city|country" key. The centre and radius are the ones the query
--    used: a reader refuses a snapshot whose centre is far from the centre it is asked about (two cities with the
--    same name). query_version and class_policy_version say which query template and class list produced the rows;
--    fetched_at is when Wikidata answered (freshness is measured from it); checksum is the SHA-256 of the canonical
--    row list. Rows are only ever deleted with their snapshot (ON DELETE CASCADE).
--
--    Purely additive: new tables, nothing reads them from older instances. PostgreSQL 17 and 18.

ALTER TABLE activities DROP CONSTRAINT activities_location_source_check;
ALTER TABLE activities
    ADD CONSTRAINT activities_location_source_check CHECK (location_source IN ('GEOAPIFY', 'WIKIDATA'));

CREATE TABLE destination_snapshots (
    id                   UUID             NOT NULL DEFAULT gen_random_uuid(),
    destination_key      VARCHAR(200)     NOT NULL,
    source               VARCHAR(20)      NOT NULL,
    status               VARCHAR(10)      NOT NULL,
    centre_latitude      DOUBLE PRECISION NOT NULL,
    centre_longitude     DOUBLE PRECISION NOT NULL,
    radius_meters        INTEGER          NOT NULL,
    query_version        VARCHAR(40)      NOT NULL,
    class_policy_version VARCHAR(40)      NOT NULL,
    languages            VARCHAR(100)     NOT NULL,
    endpoint_host        VARCHAR(100)     NOT NULL,
    fetched_at           TIMESTAMPTZ      NOT NULL,
    activated_at         TIMESTAMPTZ      NOT NULL DEFAULT now(),
    place_count          INTEGER          NOT NULL,
    rejected_count       INTEGER          NOT NULL,
    checksum             CHAR(64)         NOT NULL,
    licence              VARCHAR(40)      NOT NULL,
    attribution          VARCHAR(300)     NOT NULL,
    CONSTRAINT destination_snapshots_pkey PRIMARY KEY (id),
    CONSTRAINT destination_snapshots_key_check CHECK (btrim(destination_key) <> ''),
    CONSTRAINT destination_snapshots_source_check CHECK (source IN ('WIKIDATA')),
    CONSTRAINT destination_snapshots_status_check CHECK (status IN ('ACTIVE', 'PREVIOUS')),
    CONSTRAINT destination_snapshots_latitude_check CHECK (centre_latitude BETWEEN -90 AND 90),
    CONSTRAINT destination_snapshots_longitude_check CHECK (centre_longitude BETWEEN -180 AND 180),
    CONSTRAINT destination_snapshots_radius_check CHECK (radius_meters BETWEEN 1 AND 50000),
    CONSTRAINT destination_snapshots_counts_check CHECK (place_count >= 0 AND rejected_count >= 0),
    CONSTRAINT destination_snapshots_checksum_check CHECK (checksum ~ '^[0-9a-f]{64}$'),
    CONSTRAINT destination_snapshots_licence_check CHECK (licence IN ('CC0-1.0'))
);

CREATE UNIQUE INDEX destination_snapshots_one_active_idx ON destination_snapshots (destination_key)
    WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX destination_snapshots_one_previous_idx ON destination_snapshots (destination_key)
    WHERE status = 'PREVIOUS';

CREATE TABLE snapshot_places (
    snapshot_id UUID             NOT NULL,
    qid         VARCHAR(20)      NOT NULL,
    latitude    DOUBLE PRECISION NOT NULL,
    longitude   DOUBLE PRECISION NOT NULL,
    kind        VARCHAR(10)      NOT NULL,
    sitelinks   INTEGER          NOT NULL,
    heritage    BOOLEAN          NOT NULL,
    unesco      BOOLEAN          NOT NULL,
    labels      JSONB            NOT NULL,
    CONSTRAINT snapshot_places_pkey PRIMARY KEY (snapshot_id, qid),
    CONSTRAINT snapshot_places_snapshot_fkey FOREIGN KEY (snapshot_id)
        REFERENCES destination_snapshots (id) ON DELETE CASCADE,
    CONSTRAINT snapshot_places_qid_check CHECK (qid ~ '^Q[1-9][0-9]{0,15}$'),
    CONSTRAINT snapshot_places_latitude_check CHECK (latitude BETWEEN -90 AND 90),
    CONSTRAINT snapshot_places_longitude_check CHECK (longitude BETWEEN -180 AND 180),
    CONSTRAINT snapshot_places_kind_check CHECK (kind IN ('LANDMARK', 'MUSEUM')),
    CONSTRAINT snapshot_places_sitelinks_check CHECK (sitelinks >= 0),
    CONSTRAINT snapshot_places_labels_check CHECK (jsonb_typeof(labels) = 'object')
);
