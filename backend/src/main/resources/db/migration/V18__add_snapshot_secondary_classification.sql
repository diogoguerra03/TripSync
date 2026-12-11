-- Phase 12.3C.1H: a Wikidata museum may also be a sight in its own right (a castle that holds a museum). It stays one
-- row of snapshot_places: kind says MUSEUM and also_landmark says it is eligible for the landmarks interest too.
-- Additive: existing rows keep FALSE, which is how they were served. PostgreSQL 17 and 18.

ALTER TABLE snapshot_places ADD COLUMN also_landmark BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE snapshot_places
    ADD CONSTRAINT snapshot_places_also_landmark_check CHECK (NOT also_landmark OR kind = 'MUSEUM');
