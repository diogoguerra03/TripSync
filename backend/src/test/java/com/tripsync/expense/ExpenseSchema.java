package com.tripsync.expense;

import com.tripsync.testsupport.ScratchSchema;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.util.UUID;

/** SQL helpers for the V12 tests on a throwaway schema. Every id is random. */
final class ExpenseSchema {

    static final String FINGERPRINT = "a".repeat(64);

    private ExpenseSchema() {
    }

    static UUID user(ScratchSchema s) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'U')", id, id + "@example.com");
        return id;
    }

    /** A trip with its OWNER row, using only the columns of before V12. */
    static UUID trip(ScratchSchema s, UUID owner) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("WITH t AS (INSERT INTO trips (id, owner_id, name, destination_city, destination_country, start_date, "
                + "end_date) VALUES (?, ?, 'T', 'C', 'PT', date '2027-05-01', date '2027-05-07') "
                + "RETURNING id, owner_id) INSERT INTO trip_members (trip_id, user_id, role) "
                + "SELECT id, owner_id, 'OWNER' FROM t", id, owner);
        return id;
    }

    static UUID participant(ScratchSchema s, UUID trip, UUID user) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO trip_participants (id, trip_id, user_id) VALUES (?, ?, ?)", id, trip, user);
        return id;
    }

    static UUID guest(ScratchSchema s, UUID trip, String name) throws Exception {
        UUID id = UUID.randomUUID();
        s.exec("INSERT INTO trip_participants (id, trip_id, guest_name) VALUES (?, ?, ?)", id, trip, name);
        return id;
    }

    /** The expense row alone: it only commits together with matching shares. */
    static void insertExpense(Connection c, UUID id, UUID trip, UUID payer, UUID creator, long amount)
            throws Exception {
        run(c, "INSERT INTO expenses (id, trip_id, currency, description, category, amount_minor, expense_date, "
                + "payer_id, split_method, created_by, client_key, create_fingerprint) VALUES (?, ?, 'EUR', 'D', "
                + "'OTHER', ?, date '2027-05-02', ?, 'EXACT', ?, ?, ?)", id, trip, amount, payer, creator,
                UUID.randomUUID(), FINGERPRINT);
    }

    static void insertShare(Connection c, UUID expense, UUID trip, UUID participant, long amount) throws Exception {
        run(c, "INSERT INTO expense_shares (expense_id, trip_id, participant_id, share_minor) VALUES (?, ?, ?, ?)",
                expense, trip, participant, amount);
    }

    /** A committed expense paid by {@code payer} and owed by them alone. */
    static UUID expense(ScratchSchema s, UUID trip, UUID payer, UUID creator, long amount) throws Exception {
        UUID id = UUID.randomUUID();
        Connection c = s.connection();
        c.setAutoCommit(false);
        try {
            insertExpense(c, id, trip, payer, creator, amount);
            insertShare(c, id, trip, payer, amount);
            c.commit();
        } finally {
            c.rollback();
            c.setAutoCommit(true);
        }
        return id;
    }

    static void run(Connection c, String sql, Object... args) throws Exception {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                ps.setObject(i + 1, args[i]);
            }
            ps.execute();
        }
    }
}
