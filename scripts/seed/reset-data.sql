-- Removes the seed trips of the selected account, and with them (ON DELETE CASCADE) their members, activities,
-- participants, expenses, shares, bookings and checklists. The ids are the four derived ones, nothing is matched by
-- title, and a trip only goes if it is still owned by the selected account. Needs seed.user_id (see guard.sql).
CREATE OR REPLACE FUNCTION pg_temp.sid(key text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT overlay(md5('tripsync-seed:v1:' || current_setting('seed.user_id') || ':' || key) placing '5eed' from 1 for 4)::uuid
$$;
DELETE FROM trips
WHERE owner_id = current_setting('seed.user_id')::uuid
  AND id IN (pg_temp.sid('trip:lisbon'), pg_temp.sid('trip:edinburgh'), pg_temp.sid('trip:rome'), pg_temp.sid('trip:porto'));
