-- Phase 6.7B: optional cover photograph of a trip.
--
-- A cover is the provider, its photo id, the image URL as the provider returned it, and what the attribution needs:
-- the photographer's name and profile and the photo's page. Only the alternative text is optional. It is all or
-- nothing: trips_cover_complete_check refuses a partial cover, and an alternative text without a cover. That check
-- uses only num_nulls and IS NULL, so it is always TRUE or FALSE. The other checks are UNKNOWN (and so pass) for
-- NULL, which is only possible when the whole cover is absent (the alternative text apart).
--
-- The URL checks are a backstop, not the validation: the application parses and validates every URL before it is
-- stored. Image bytes and provider responses are not stored, nor the download address.
--
-- Locking and deployment: adding nullable columns without a default rewrites nothing; validating the new checks
-- scans trips once while it is locked. Existing rows stay valid with every new column NULL. Purely additive: older
-- instances neither read nor write these columns, and their trip updates name their columns, so a cover survives
-- them. No index: nothing queries by cover.

ALTER TABLE trips
    ADD COLUMN cover_provider          VARCHAR(20),
    ADD COLUMN cover_photo_id          VARCHAR(64),
    ADD COLUMN cover_image_url         VARCHAR(1000),
    ADD COLUMN cover_photographer_name VARCHAR(200),
    ADD COLUMN cover_photographer_url  VARCHAR(500),
    ADD COLUMN cover_photo_url         VARCHAR(500),
    ADD COLUMN cover_alt_text          VARCHAR(300),
    ADD CONSTRAINT trips_cover_complete_check CHECK (
        (num_nulls(cover_provider, cover_photo_id, cover_image_url, cover_photographer_name, cover_photographer_url,
                cover_photo_url) = 6 AND cover_alt_text IS NULL)
        OR num_nulls(cover_provider, cover_photo_id, cover_image_url, cover_photographer_name,
                cover_photographer_url, cover_photo_url) = 0),
    ADD CONSTRAINT trips_cover_provider_check CHECK (cover_provider IN ('UNSPLASH')),
    ADD CONSTRAINT trips_cover_text_check CHECK (
        cover_photo_id ~ '^[A-Za-z0-9_-]+$' AND btrim(cover_photographer_name) <> ''
        AND (cover_alt_text IS NULL OR btrim(cover_alt_text) <> '')),
    ADD CONSTRAINT trips_cover_url_check CHECK (
        cover_image_url LIKE 'https://images.unsplash.com/%'
        AND cover_photographer_url LIKE 'https://unsplash.com/%'
        AND cover_photo_url LIKE 'https://unsplash.com/%');
