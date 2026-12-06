-- Local development demo data (see README "Local demo data"). Plain SQL, no psql meta-commands, so it also runs over
-- JDBC. It does NOT check its target: seed.mjs puts guard.sql in front of it, and nothing else should run it against
-- a real database. Needs two transaction settings: seed.user_id (an EXISTING account, never created here) and
-- seed.base_date (the first day of the first trip, a future date).
--
-- Ownership: every row has an id derived from the account id and a fixed key (pg_temp.sid), always starting with
-- 5eed. Reset deletes by exactly those four trip ids, nothing else. Rerunning inserts only what is missing
-- (ON CONFLICT DO NOTHING) and never changes a row that exists.
--
-- Everything is synthetic: booking references, providers and amounts are made up. Coordinates are approximate
-- positions of well-known public places, written down here as fixtures; no provider is ever called. The schema only
-- allows the location source GEOAPIFY, so fixture places carry that value and an attribution saying what they are.

CREATE OR REPLACE FUNCTION pg_temp.sid(key text) RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT overlay(md5('tripsync-seed:v1:' || current_setting('seed.user_id') || ':' || key) placing '5eed' from 1 for 4)::uuid
$$;
CREATE OR REPLACE FUNCTION pg_temp.seed_user() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT current_setting('seed.user_id')::uuid $$;
CREATE OR REPLACE FUNCTION pg_temp.seed_base() RETURNS date LANGUAGE sql STABLE AS $$ SELECT current_setting('seed.base_date')::date $$;

-- ---- trips and their OWNER memberships (the deferred foreign key wants both by COMMIT)
INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, end_date, description,
                   currency, budget_minor)
SELECT pg_temp.sid('trip:' || v.k), pg_temp.seed_user(), v.name, v.city, v.country, pg_temp.seed_base() + v.first,
       pg_temp.seed_base() + v.last, v.descr, v.currency, v.budget
FROM (VALUES
    ('lisbon', 'Spring in Lisbon — Deterministic QA', 'Lisbon', 'PT', 0, 3,
     'Local QA seed. Day 1: five untimed stops in a zigzag order (optimization succeeds). Day 2: one planned stop has no location (optimization blocked). Day 3: overlapping times, a cancelled booking and a booking on the wrong date. Day 4: nothing planned. Spending is over budget.',
     'EUR', 60000::bigint),
    ('edinburgh', 'Edinburgh City Break — Complete demo', 'Edinburgh', 'GB', 14, 18,
     'Local QA seed. A complete, tidy five-day plan with flights, a stay, activity bookings, expenses within budget and checklists. No conflicts on purpose.',
     'GBP', 180000::bigint),
    ('rome', 'Summer in Rome — Future AI testing', 'Rome', 'IT', 56, 62,
     'Local QA seed. Partly planned: three empty days, untimed stops and similar activities for duplicate detection.',
     'EUR', 150000::bigint),
    ('porto', 'Weekend in Porto — Empty states', 'Porto', 'PT', 88, 90,
     'Local QA seed. Nothing planned: no activities, bookings, expenses or checklists.',
     'EUR', NULL::bigint)
) AS v(k, name, city, country, first, last, descr, currency, budget)
ON CONFLICT (id) DO NOTHING;

INSERT INTO trip_members (trip_id, user_id, role)
SELECT id, owner_id, 'OWNER' FROM trips WHERE id IN (
    pg_temp.sid('trip:lisbon'), pg_temp.sid('trip:edinburgh'), pg_temp.sid('trip:rome'), pg_temp.sid('trip:porto'))
ON CONFLICT (trip_id, user_id) DO NOTHING;

-- ---- activities: (key, trip, title, description, category, day offset, start, end, place name, status, position, lat, lon)
-- day offset NULL = the unscheduled backlog. Positions only order the untimed ones of a day.
INSERT INTO activities (id, trip_id, title, description, category, activity_date, start_time, end_time, location_name,
                        status, position, created_by, latitude, longitude, location_source, place_attribution)
SELECT pg_temp.sid('act:' || v.k), t.id, v.title, v.descr, v.cat, t.start_date + v.dayoff, v.st::time, v.en::time,
       v.place, v.status, v.pos, pg_temp.seed_user(), v.lat::double precision, v.lon::double precision,
       CASE WHEN v.lat IS NULL THEN NULL ELSE 'GEOAPIFY' END,
       CASE WHEN v.lat IS NULL THEN NULL ELSE 'Local QA fixture: approximate position of a public place' END
FROM (VALUES
    -- Lisbon, day 1: untimed, zigzagging between Belém and Baixa
    ('lis-belem-tower', 'lisbon', 'Belém Tower', NULL, 'SIGHTSEEING', 0, NULL, NULL, 'Belém', 'PLANNED', 0, 38.6916, -9.2160),
    ('lis-comercio', 'lisbon', 'Praça do Comércio', NULL, 'SIGHTSEEING', 0, NULL, NULL, 'Baixa', 'PLANNED', 1, 38.7075, -9.1364),
    ('lis-jeronimos', 'lisbon', 'Jerónimos Monastery', NULL, 'SIGHTSEEING', 0, NULL, NULL, 'Belém', 'PLANNED', 2, 38.6979, -9.2065),
    ('lis-rossio', 'lisbon', 'Rossio Square', NULL, 'LEISURE', 0, NULL, NULL, 'Baixa', 'PLANNED', 3, 38.7139, -9.1394),
    ('lis-pasteis', 'lisbon', 'Pastel de nata tasting in Belém', NULL, 'FOOD_AND_DRINK', 0, NULL, NULL, 'Belém', 'PLANNED', 4, 38.6975, -9.2032),
    ('lis-lift', 'lisbon', 'Santa Justa Lift', NULL, 'SIGHTSEEING', 0, NULL, NULL, 'Baixa', 'PLANNED', 5, 38.7120, -9.1394),
    -- Lisbon, day 2: a completed stop, and one planned stop with no location (blocks optimization)
    ('lis-ribeira', 'lisbon', 'Lunch at Mercado da Ribeira', NULL, 'FOOD_AND_DRINK', 1, NULL, NULL, 'Cais do Sodré', 'COMPLETED', 0, 38.7068, -9.1458),
    ('lis-castle', 'lisbon', 'Castelo de São Jorge', NULL, 'SIGHTSEEING', 1, NULL, NULL, 'Alfama', 'PLANNED', 1, 38.7139, -9.1334),
    ('lis-stroll', 'lisbon', 'Evening stroll through Alfama', 'No location on purpose.', 'LEISURE', 1, NULL, NULL, NULL, 'PLANNED', 2, NULL, NULL),
    ('lis-miradouro', 'lisbon', 'Miradouro da Senhora do Monte', NULL, 'LEISURE', 1, NULL, NULL, 'Graça', 'PLANNED', 3, 38.7197, -9.1325),
    -- Lisbon, day 3: timed; the first two overlap by 30 minutes
    ('lis-tram', 'lisbon', 'Tram 28 ride', NULL, 'LEISURE', 2, '10:00', '11:30', 'Martim Moniz', 'PLANNED', 0, 38.7167, -9.1354),
    ('lis-se', 'lisbon', 'Sé de Lisboa and Alfama walk', NULL, 'SIGHTSEEING', 2, '11:00', '12:30', 'Sé de Lisboa', 'PLANNED', 1, 38.7099, -9.1330),
    ('lis-oceanario', 'lisbon', 'Oceanário de Lisboa', 'Its ticket booking is dated a day too early on purpose.', 'LEISURE', 2, '14:00', '16:00', 'Parque das Nações', 'PLANNED', 2, 38.7637, -9.0939),
    ('lis-fado', 'lisbon', 'Fado dinner in Alfama', 'Its only booking is cancelled on purpose.', 'FOOD_AND_DRINK', 2, '19:30', '21:30', 'Alfama', 'PLANNED', 3, 38.7112, -9.1303),
    -- Lisbon, day 4: only a cancelled activity, so the day counts as empty
    ('lis-sintra', 'lisbon', 'Sintra day trip', 'Cancelled.', 'SIGHTSEEING', 3, NULL, NULL, 'Palácio da Pena', 'CANCELLED', 0, 38.7876, -9.3906),
    -- Lisbon, backlog
    ('lis-azulejos', 'lisbon', 'Souvenir shopping (azulejos)', NULL, 'SHOPPING', NULL, NULL, NULL, NULL, 'PLANNED', 0, NULL, NULL),
    ('lis-cristo', 'lisbon', 'Cristo Rei viewpoint', NULL, 'SIGHTSEEING', NULL, NULL, NULL, 'Almada', 'PLANNED', 1, 38.6797, -9.1711),

    -- Edinburgh: tidy, everything located, generous gaps, nothing overlapping
    ('edi-lunch1', 'edinburgh', 'Lunch in the Grassmarket', NULL, 'FOOD_AND_DRINK', 0, '12:30', '13:30', 'Grassmarket', 'PLANNED', 0, 55.9475, -3.1960),
    ('edi-royal-mile', 'edinburgh', 'Royal Mile and St Giles'' Cathedral', NULL, 'SIGHTSEEING', 0, '14:30', '16:30', 'Royal Mile', 'PLANNED', 1, 55.9496, -3.1909),
    ('edi-dinner1', 'edinburgh', 'Dinner in the Old Town', NULL, 'FOOD_AND_DRINK', 0, '19:30', '21:00', 'Old Town', 'PLANNED', 2, 55.9498, -3.1885),
    ('edi-castle', 'edinburgh', 'Edinburgh Castle', NULL, 'SIGHTSEEING', 1, '09:30', '12:00', 'Edinburgh Castle', 'PLANNED', 0, 55.9486, -3.1999),
    ('edi-lunch2', 'edinburgh', 'Lunch on Victoria Street', NULL, 'FOOD_AND_DRINK', 1, '13:00', '14:00', 'Victoria Street', 'PLANNED', 1, 55.9487, -3.1955),
    ('edi-museum', 'edinburgh', 'National Museum of Scotland', NULL, 'SIGHTSEEING', 1, '15:00', '17:00', 'Chambers Street', 'PLANNED', 2, 55.9470, -3.1892),
    ('edi-arthur', 'edinburgh', 'Arthur''s Seat hike', NULL, 'NATURE', 2, '10:00', '13:00', 'Holyrood Park', 'PLANNED', 0, 55.9441, -3.1618),
    ('edi-holyrood', 'edinburgh', 'Palace of Holyroodhouse', NULL, 'SIGHTSEEING', 2, '14:00', '15:30', 'Holyrood', 'PLANNED', 1, 55.9526, -3.1717),
    ('edi-calton', 'edinburgh', 'Evening walk on Calton Hill', NULL, 'LEISURE', 2, '19:00', '20:30', 'Calton Hill', 'PLANNED', 2, 55.9553, -3.1823),
    ('edi-botanic', 'edinburgh', 'Royal Botanic Garden', NULL, 'NATURE', 3, '10:00', '12:30', 'Inverleith', 'PLANNED', 0, 55.9653, -3.2096),
    ('edi-lunch3', 'edinburgh', 'Lunch in Stockbridge', NULL, 'FOOD_AND_DRINK', 3, '13:30', '14:30', 'Stockbridge', 'PLANNED', 1, 55.9590, -3.2100),
    ('edi-dean', 'edinburgh', 'Dean Village walk', NULL, 'LEISURE', 3, '15:30', '17:00', 'Dean Village', 'PLANNED', 2, 55.9529, -3.2178),
    ('edi-dinner2', 'edinburgh', 'Dinner in Leith', NULL, 'FOOD_AND_DRINK', 3, '19:30', '21:30', 'The Shore, Leith', 'PLANNED', 3, 55.9760, -3.1670),
    ('edi-scott', 'edinburgh', 'Scott Monument', NULL, 'SIGHTSEEING', 4, '09:30', '11:00', 'Princes Street Gardens', 'PLANNED', 0, 55.9525, -3.1934),
    ('edi-shopping', 'edinburgh', 'Last shopping on Princes Street', NULL, 'SHOPPING', 4, '11:30', '13:00', 'Princes Street', 'PLANNED', 1, 55.9520, -3.1960),
    ('edi-transfer', 'edinburgh', 'Transfer to the airport', NULL, 'TRANSPORT', 4, '15:00', '16:00', 'Waverley Station', 'PLANNED', 2, 55.9520, -3.1896),

    -- Rome: partly planned
    ('rom-colosseum', 'rome', 'Colosseum', NULL, 'SIGHTSEEING', 0, NULL, NULL, 'Colosseum', 'PLANNED', 0, 41.8902, 12.4922),
    ('rom-forum', 'rome', 'Roman Forum', NULL, 'SIGHTSEEING', 0, NULL, NULL, 'Roman Forum', 'PLANNED', 1, 41.8925, 12.4853),
    ('rom-palatine', 'rome', 'Palatine Hill', NULL, 'SIGHTSEEING', 0, NULL, NULL, 'Palatine Hill', 'PLANNED', 2, 41.8892, 12.4875),
    ('rom-vatican', 'rome', 'Vatican Museums', NULL, 'SIGHTSEEING', 1, '09:00', '12:00', 'Vatican City', 'PLANNED', 0, 41.9065, 12.4536),
    ('rom-peters', 'rome', 'St. Peter''s Basilica', NULL, 'SIGHTSEEING', 1, '13:00', '14:30', 'Vatican City', 'PLANNED', 1, 41.9022, 12.4539),
    ('rom-trevi', 'rome', 'Trevi Fountain', NULL, 'SIGHTSEEING', 2, NULL, NULL, 'Trevi Fountain', 'PLANNED', 0, 41.9009, 12.4833),
    ('rom-pantheon', 'rome', 'Pantheon', NULL, 'SIGHTSEEING', 2, NULL, NULL, 'Pantheon', 'PLANNED', 1, 41.8986, 12.4769),
    ('rom-navona', 'rome', 'Piazza Navona', NULL, 'LEISURE', 2, NULL, NULL, 'Piazza Navona', 'PLANNED', 2, 41.8992, 12.4730),
    ('rom-trastevere', 'rome', 'Trastevere evening walk', NULL, 'LEISURE', 3, NULL, NULL, 'Trastevere', 'PLANNED', 0, 41.8896, 12.4698),
    -- Rome, backlog: near-duplicates of the above on purpose
    ('rom-dup-colosseum', 'rome', 'Visit the Colosseum', NULL, 'SIGHTSEEING', NULL, NULL, NULL, 'Colosseum', 'PLANNED', 0, 41.8902, 12.4922),
    ('rom-dup-pantheon', 'rome', 'Pantheon', NULL, 'SIGHTSEEING', NULL, NULL, NULL, 'Pantheon', 'PLANNED', 1, 41.8986, 12.4769),
    ('rom-dup-trevi', 'rome', 'Trevi Fountain at night', NULL, 'SIGHTSEEING', NULL, NULL, NULL, 'Trevi Fountain', 'PLANNED', 2, 41.9009, 12.4833),
    ('rom-steps', 'rome', 'Spanish Steps', NULL, 'SIGHTSEEING', NULL, NULL, NULL, 'Piazza di Spagna', 'PLANNED', 3, 41.9060, 12.4828)
) AS v(k, trip, title, descr, cat, dayoff, st, en, place, status, pos, lat, lon)
JOIN trips t ON t.id = pg_temp.sid('trip:' || v.trip)
ON CONFLICT (id) DO NOTHING;

-- ---- participants (the owner's financial identity; created only for trips that have expenses)
INSERT INTO trip_participants (id, trip_id, user_id)
SELECT pg_temp.sid('part:' || k), pg_temp.sid('trip:' || k), pg_temp.seed_user()
FROM (VALUES ('lisbon'), ('edinburgh'), ('rome')) AS v(k)
ON CONFLICT DO NOTHING;

-- ---- expenses, each paid and wholly shared by the owner: (key, trip, description, category, amount in minor units, day offset from the trip start)
INSERT INTO expenses (id, trip_id, currency, description, category, amount_minor, expense_date, payer_id, split_method,
                      notes, created_by, client_key, create_fingerprint)
SELECT pg_temp.sid('exp:' || v.k), t.id, t.currency, v.descr, v.cat, v.amount, t.start_date + v.dayoff,
       (SELECT p.id FROM trip_participants p WHERE p.trip_id = t.id AND p.user_id = pg_temp.seed_user()), 'EQUAL',
       'Synthetic seed expense.', pg_temp.seed_user(), pg_temp.sid('key:' || v.k),
       encode(sha256(convert_to('tripsync-seed:' || v.k, 'UTF8')), 'hex')
FROM (VALUES
    ('lis-hotel', 'lisbon', 'Hotel deposit', 'ACCOMMODATION', 42000, -30),
    ('lis-fado', 'lisbon', 'Fado dinner deposit', 'FOOD_AND_DRINK', 8000, -20),
    ('lis-ocean', 'lisbon', 'Oceanário tickets', 'ACTIVITIES', 4400, -10),
    ('lis-transfer', 'lisbon', 'Airport transfers', 'TRANSPORT', 3200, 0),
    ('lis-dinner', 'lisbon', 'Dinner in Baixa', 'FOOD_AND_DRINK', 6850, 1),
    ('lis-souvenirs', 'lisbon', 'Souvenirs', 'SHOPPING', 5200, 2),
    ('edi-hotel', 'edinburgh', 'Hotel, five nights', 'ACCOMMODATION', 62500, -45),
    ('edi-flight-out', 'edinburgh', 'Outbound flight', 'TRANSPORT', 12900, -45),
    ('edi-flight-back', 'edinburgh', 'Return flight', 'TRANSPORT', 11800, -45),
    ('edi-castle', 'edinburgh', 'Castle tickets', 'ACTIVITIES', 2200, -7),
    ('edi-dinner1', 'edinburgh', 'Dinner in the Old Town', 'FOOD_AND_DRINK', 6200, 0),
    ('edi-lunches', 'edinburgh', 'Lunches', 'FOOD_AND_DRINK', 7200, 2),
    ('edi-dinner2', 'edinburgh', 'Dinner in Leith', 'FOOD_AND_DRINK', 7400, 3),
    ('edi-bus', 'edinburgh', 'Local buses', 'TRANSPORT', 1800, 2),
    ('edi-souvenirs', 'edinburgh', 'Souvenirs', 'SHOPPING', 4500, 4),
    ('rom-hotel', 'rome', 'Hotel deposit', 'ACCOMMODATION', 38000, -40),
    ('rom-flight', 'rome', 'Outbound flight', 'TRANSPORT', 21000, -40)
) AS v(k, trip, descr, cat, amount, dayoff)
JOIN trips t ON t.id = pg_temp.sid('trip:' || v.trip)
ON CONFLICT DO NOTHING;

INSERT INTO expense_shares (expense_id, trip_id, participant_id, share_minor)
SELECT e.id, e.trip_id, e.payer_id, e.amount_minor FROM expenses e
WHERE e.trip_id IN (pg_temp.sid('trip:lisbon'), pg_temp.sid('trip:edinburgh'), pg_temp.sid('trip:rome'))
  AND e.id IN (SELECT pg_temp.sid('exp:' || k) FROM unnest(ARRAY[
      'lis-hotel','lis-fado','lis-ocean','lis-transfer','lis-dinner','lis-souvenirs',
      'edi-hotel','edi-flight-out','edi-flight-back','edi-castle','edi-dinner1','edi-lunches','edi-dinner2','edi-bus','edi-souvenirs',
      'rom-hotel','rom-flight']) AS k)
ON CONFLICT DO NOTHING;

-- ---- bookings: (key, trip, category, status, title, provider, reference, start day, start time, start zone, end day,
--      end time, end zone, origin, destination, place, activity key, expense key). References are invented.
INSERT INTO bookings (id, trip_id, category, status, title, provider, confirmation_ref, start_date, start_time, start_tz,
                      end_date, end_time, end_tz, origin, destination, location_name, notes, activity_id, expense_id,
                      created_by)
SELECT pg_temp.sid('book:' || v.k), t.id, v.cat, v.status, v.title, v.provider, v.ref, t.start_date + v.sday,
       v.stime::time, v.stz, t.start_date + v.eday, v.etime::time, v.etz, v.origin, v.dest, v.place,
       'Synthetic seed booking, not a real reservation.',
       CASE WHEN v.act IS NULL THEN NULL ELSE pg_temp.sid('act:' || v.act) END,
       CASE WHEN v.exp IS NULL THEN NULL ELSE pg_temp.sid('exp:' || v.exp) END, pg_temp.seed_user()
FROM (VALUES
    ('lis-hotel', 'lisbon', 'ACCOMMODATION', 'BOOKED', 'Hotel in Baixa', 'Demo Hotels', 'SEED-LIS-HOTEL', 0, NULL, NULL, 3, NULL, NULL, NULL, NULL, 'Baixa', NULL, 'lis-hotel'),
    ('lis-ocean', 'lisbon', 'ACTIVITY', 'BOOKED', 'Oceanário tickets', 'Demo Tickets', 'SEED-LIS-OCEAN', 1, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'Parque das Nações', 'lis-oceanario', 'lis-ocean'),
    ('lis-fado', 'lisbon', 'RESTAURANT', 'CANCELLED', 'Fado dinner reservation', 'Demo Dining', 'SEED-LIS-FADO', 2, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'Alfama', 'lis-fado', NULL),
    ('edi-out', 'edinburgh', 'FLIGHT', 'BOOKED', 'Flight to Edinburgh', 'Demo Airlines', 'SEED-EDI-OUT', 0, '07:45', 'Europe/Lisbon', 0, '10:45', 'Europe/London', 'Lisbon (LIS)', 'Edinburgh (EDI)', NULL, NULL, 'edi-flight-out'),
    ('edi-back', 'edinburgh', 'FLIGHT', 'BOOKED', 'Flight home', 'Demo Airlines', 'SEED-EDI-BACK', 4, '17:30', 'Europe/London', 4, '20:45', 'Europe/Lisbon', 'Edinburgh (EDI)', 'Lisbon (LIS)', NULL, NULL, 'edi-flight-back'),
    ('edi-hotel', 'edinburgh', 'ACCOMMODATION', 'BOOKED', 'Hotel in the Old Town', 'Demo Hotels', 'SEED-EDI-HOTEL', 0, NULL, NULL, 4, NULL, NULL, NULL, NULL, 'Old Town', NULL, 'edi-hotel'),
    ('edi-castle', 'edinburgh', 'ACTIVITY', 'BOOKED', 'Edinburgh Castle tickets', 'Demo Tickets', 'SEED-EDI-CASTLE', 1, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'Edinburgh Castle', 'edi-castle', 'edi-castle'),
    ('edi-dinner1', 'edinburgh', 'RESTAURANT', 'BOOKED', 'Old Town dinner table', 'Demo Dining', 'SEED-EDI-DINNER', 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'Old Town', 'edi-dinner1', NULL),
    ('rom-flight', 'rome', 'FLIGHT', 'BOOKED', 'Flight to Rome', 'Demo Airlines', 'SEED-ROM-OUT', 0, '09:10', 'Europe/Lisbon', 0, '12:50', 'Europe/Rome', 'Lisbon (LIS)', 'Rome (FCO)', NULL, NULL, 'rom-flight'),
    ('rom-hotel', 'rome', 'ACCOMMODATION', 'BOOKED', 'Hotel near the Pantheon', 'Demo Hotels', 'SEED-ROM-HOTEL', 0, NULL, NULL, 6, NULL, NULL, NULL, NULL, 'Centro Storico', NULL, 'rom-hotel')
) AS v(k, trip, cat, status, title, provider, ref, sday, stime, stz, eday, etime, etz, origin, dest, place, act, exp)
JOIN trips t ON t.id = pg_temp.sid('trip:' || v.trip)
ON CONFLICT (id) DO NOTHING;

-- ---- checklists (Edinburgh only): items are (checklist, title, done, assigned to the owner)
INSERT INTO checklists (id, trip_id, title, position, created_by)
SELECT pg_temp.sid('list:' || v.k), pg_temp.sid('trip:edinburgh'), v.title, v.pos, pg_temp.seed_user()
FROM (VALUES ('packing', 'Packing', 0), ('before', 'Before we leave', 1), ('documents', 'Documents and tickets', 2))
    AS v(k, title, pos)
ON CONFLICT (id) DO NOTHING;

INSERT INTO checklist_items (id, trip_id, checklist_id, title, assignee_id, position, completed_at, completed_by, created_by)
SELECT pg_temp.sid('item:' || v.list || ':' || v.pos), pg_temp.sid('trip:edinburgh'), pg_temp.sid('list:' || v.list),
       v.title, CASE WHEN v.mine THEN pg_temp.seed_user() END, v.pos,
       CASE WHEN v.done THEN now() END, CASE WHEN v.done THEN pg_temp.seed_user() END, pg_temp.seed_user()
FROM (VALUES
    ('packing', 0, 'Waterproof jacket', true, false),
    ('packing', 1, 'Comfortable walking shoes', true, false),
    ('packing', 2, 'UK power adapter (type G)', false, true),
    ('packing', 3, 'Portable phone charger', false, false),
    ('packing', 4, 'Layers for changeable weather', false, false),
    ('before', 0, 'Check in online for both flights', false, true),
    ('before', 1, 'Download offline maps', true, false),
    ('before', 2, 'Buy travel insurance', true, false),
    ('before', 3, 'Get some pounds in cash', false, false),
    ('documents', 0, 'Passports or ID cards', true, false),
    ('documents', 1, 'Hotel confirmation saved offline', true, false),
    ('documents', 2, 'Castle tickets saved offline', false, true)
) AS v(list, pos, title, done, mine)
ON CONFLICT (id) DO NOTHING;

-- ---- what is there now, for the person running it: trip | activities | bookings | expenses | checklists
SELECT t.name, (SELECT count(*) FROM activities a WHERE a.trip_id = t.id),
       (SELECT count(*) FROM bookings b WHERE b.trip_id = t.id),
       (SELECT count(*) FROM expenses e WHERE e.trip_id = t.id),
       (SELECT count(*) FROM checklists c WHERE c.trip_id = t.id)
FROM trips t
WHERE t.id IN (pg_temp.sid('trip:lisbon'), pg_temp.sid('trip:edinburgh'), pg_temp.sid('trip:rome'), pg_temp.sid('trip:porto'))
ORDER BY t.start_date;
