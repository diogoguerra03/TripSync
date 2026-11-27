-- Phase 6.2: optional geographic location of an activity.
--
-- A location ("place" in the API) is latitude + longitude + source, with optionally the provider's identifier and
-- the attribution to show for the data. It is all or nothing: activities_place_complete_check refuses half a pair,
-- coordinates without a source and provider metadata without coordinates. That check uses only IS [NOT] NULL, so it
-- is always TRUE or FALSE. The other checks are UNKNOWN (and so pass) for NULL, which is only possible when the
-- whole location is absent.
--
-- The range checks also refuse the non-finite values: PostgreSQL sorts NaN above every other value, so NaN and
-- Infinity fail the upper bound and -Infinity the lower one.
--
-- location_source says which provider the client CLAIMS the data came from; nothing verifies it. place_attribution
-- is plain text and need not name only OpenStreetMap (results can also come from other sources, such as GeoNames).
-- location_name and address stay independent, user-editable text.
--
-- Not enforced here: rounding to six decimals (the application's), and any relation between the address and the
-- coordinates (the service clears the location when the address changes). No PostGIS and no index: nothing queries
-- by position.
--
-- Locking and deployment: adding nullable columns without a default rewrites nothing; validating the new checks
-- scans activities once while it is locked. Existing rows stay valid with every new column NULL. Purely additive:
-- older instances neither read nor write these columns, so an older instance that changes an address leaves the
-- location behind. PostgreSQL 17 and 18: only long-standing features.

ALTER TABLE activities
    ADD COLUMN latitude          DOUBLE PRECISION,
    ADD COLUMN longitude         DOUBLE PRECISION,
    ADD COLUMN location_source   VARCHAR(20),
    ADD COLUMN place_id          VARCHAR(512),
    ADD COLUMN place_attribution VARCHAR(300),
    ADD CONSTRAINT activities_place_complete_check CHECK (
        (latitude IS NULL AND longitude IS NULL AND location_source IS NULL
            AND place_id IS NULL AND place_attribution IS NULL)
        OR (latitude IS NOT NULL AND longitude IS NOT NULL AND location_source IS NOT NULL)),
    ADD CONSTRAINT activities_latitude_check CHECK (latitude BETWEEN -90 AND 90),
    ADD CONSTRAINT activities_longitude_check CHECK (longitude BETWEEN -180 AND 180),
    ADD CONSTRAINT activities_location_source_check CHECK (location_source IN ('GEOAPIFY'));
