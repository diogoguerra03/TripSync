-- Phase 8.2: shared checklists of a trip.
--
-- Every item carries trip_id: its checklist reference (trip_id, checklist_id) and its assignee reference
-- (trip_id, assignee_id) are both composite, so neither can name something of another trip.
--
-- ASSIGNEE: a CURRENT member. The reference is to the membership itself with ON DELETE SET NULL (assignee_id), so
-- leaving or removal unassigns in the same statement, also from an application instance that knows nothing of
-- checklists. Only assignee_id is cleared; trip_id stays. The column list of SET NULL needs PostgreSQL 15 or later.
-- The trigger below then moves the item's version, so that an edit based on the item as it was assigned is refused
-- and cannot assign the person again after they rejoin.
--
-- version belongs to the CONTENT (title, assignee). Completion and position change without it, so ticking and
-- reordering never conflict with editing.
--
-- completed_at with completed_by: both or neither. created_by and completed_by are accounts, without cascade, and are
-- not tied to memberships: they stay when someone leaves. A future account deletion has to cover them.
--
-- Deleting a trip takes its checklists, and a checklist its items. Per-trip and per-checklist limits are the
-- application's, exact under the trip lock.
--
-- Deployment: two new, empty tables. Adding their foreign keys briefly blocks writes to trips, trip_members and
-- users. Additive: older instances ignore the tables, and their removals and trip deletions are handled here.

CREATE TABLE checklists (
    id         UUID         NOT NULL DEFAULT gen_random_uuid(),
    trip_id    UUID         NOT NULL,
    title      VARCHAR(100) NOT NULL,
    position   INTEGER      NOT NULL,
    version    INTEGER      NOT NULL DEFAULT 0,
    created_by UUID         NOT NULL,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT checklists_pkey PRIMARY KEY (id),
    CONSTRAINT checklists_trip_id_key UNIQUE (trip_id, id),
    CONSTRAINT checklists_trip_fk FOREIGN KEY (trip_id) REFERENCES trips (id) ON DELETE CASCADE,
    CONSTRAINT checklists_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
    CONSTRAINT checklists_title_check CHECK (btrim(title, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT checklists_position_check CHECK (position >= 0),
    CONSTRAINT checklists_version_check CHECK (version >= 0)
);

CREATE INDEX checklists_trip_position_idx ON checklists (trip_id, position, id);

CREATE TABLE checklist_items (
    id           UUID         NOT NULL DEFAULT gen_random_uuid(),
    trip_id      UUID         NOT NULL,
    checklist_id UUID         NOT NULL,
    title        VARCHAR(200) NOT NULL,
    assignee_id  UUID,
    position     INTEGER      NOT NULL,
    version      INTEGER      NOT NULL DEFAULT 0,
    completed_at TIMESTAMPTZ,
    completed_by UUID,
    created_by   UUID         NOT NULL,
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT checklist_items_pkey PRIMARY KEY (id),
    CONSTRAINT checklist_items_checklist_fk FOREIGN KEY (trip_id, checklist_id)
        REFERENCES checklists (trip_id, id) ON DELETE CASCADE,
    CONSTRAINT checklist_items_assignee_fk FOREIGN KEY (trip_id, assignee_id)
        REFERENCES trip_members (trip_id, user_id) ON DELETE SET NULL (assignee_id),
    CONSTRAINT checklist_items_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
    CONSTRAINT checklist_items_completed_by_fk FOREIGN KEY (completed_by) REFERENCES users (id),
    CONSTRAINT checklist_items_title_check CHECK (btrim(title, E' \t\n\r\f\x0B') <> ''),
    CONSTRAINT checklist_items_position_check CHECK (position >= 0),
    CONSTRAINT checklist_items_version_check CHECK (version >= 0),
    CONSTRAINT checklist_items_completed_check CHECK (num_nonnulls(completed_at, completed_by) IN (0, 2))
);

CREATE INDEX checklist_items_order_idx ON checklist_items (trip_id, checklist_id, position, id);

-- For the unassignment that a departure causes.
CREATE INDEX checklist_items_assignee_idx ON checklist_items (trip_id, assignee_id) WHERE assignee_id IS NOT NULL;

-- Fires for the referential action too. A write that already moved the version (the application's own unassignment)
-- is left alone.
CREATE FUNCTION checklist_item_unassigned() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.version = OLD.version THEN
        NEW.version := OLD.version + 1;
        NEW.updated_at := clock_timestamp();
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER checklist_items_unassigned_trigger
    BEFORE UPDATE OF assignee_id ON checklist_items
    FOR EACH ROW
    WHEN (OLD.assignee_id IS NOT NULL AND NEW.assignee_id IS NULL)
    EXECUTE FUNCTION checklist_item_unassigned();
