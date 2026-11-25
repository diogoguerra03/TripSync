package com.tripsync.testsupport;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.ThreadLocalRandom;
import org.flywaydb.core.Flyway;

/**
 * A throwaway schema (prefix + 12 random hex digits) inside the guarded test database, created on
 * {@link #create} and dropped (CASCADE) on {@link #close}. Names are checked with
 * {@link TestDatabase#isScratchSchemaName} before anything is created or dropped, so only these schemas can ever
 * be touched. The shared connection has autocommit on and search_path set to the schema. No Spring context.
 */
public final class ScratchSchema implements AutoCloseable {

    private final String name;
    private final Connection connection;

    private ScratchSchema(String name, Connection connection) {
        this.name = name;
        this.connection = connection;
    }

    /** @param prefix for example {@code v6_scratch_} */
    public static ScratchSchema create(String prefix) throws Exception {
        byte[] bytes = new byte[6];
        ThreadLocalRandom.current().nextBytes(bytes);
        String name = prefix + HexFormat.of().formatHex(bytes);
        assertThat(TestDatabase.isScratchSchemaName(name)).as("scratch schema name").isTrue();
        Connection c = connect();
        try {
            exec(c, "CREATE SCHEMA " + name);
        } catch (Throwable e) {
            c.close();
            throw e;
        }
        ScratchSchema schema = new ScratchSchema(name, c);
        exec(c, "SET search_path TO " + name);
        return schema;
    }

    public String name() {
        return name;
    }

    public Connection connection() {
        return connection;
    }

    /** A new connection to the guarded database with search_path set to this schema (caller closes it). */
    public Connection newConnection() throws Exception {
        Connection c = connect();
        exec(c, "SET search_path TO " + name);
        return c;
    }

    public Flyway flyway(String target) {
        TestDatabase.Settings s = TestDatabase.settings();
        var config = Flyway.configure()
                .dataSource(s.url(), s.username(), s.password())
                .schemas(name)
                .defaultSchema(name)
                .locations("classpath:db/migration")
                .cleanDisabled(true);
        if (target != null) {
            config.target(target);
        }
        return config.load();
    }

    public void exec(String sql, Object... args) throws Exception {
        exec(connection, sql, args);
    }

    public List<Map<String, Object>> query(String sql) throws Exception {
        List<Map<String, Object>> rows = new ArrayList<>();
        try (Statement st = connection.createStatement(); ResultSet rs = st.executeQuery(sql)) {
            var meta = rs.getMetaData();
            while (rs.next()) {
                Map<String, Object> row = new LinkedHashMap<>();
                for (int i = 1; i <= meta.getColumnCount(); i++) {
                    row.put(meta.getColumnName(i), rs.getObject(i));
                }
                rows.add(row);
            }
        }
        return rows;
    }

    public long count(String fromAndWhere) throws Exception {
        return (Long) query("SELECT count(*) AS n FROM " + fromAndWhere).get(0).get("n");
    }

    @Override
    public void close() throws Exception {
        assertThat(TestDatabase.isScratchSchemaName(name)).isTrue();
        try {
            connection.setAutoCommit(true);
            exec(connection, "DROP SCHEMA IF EXISTS " + name + " CASCADE");
        } finally {
            connection.close();
        }
        try (Connection c = connect()) {
            try (PreparedStatement ps = c.prepareStatement("SELECT count(*) FROM pg_namespace WHERE nspname = ?")) {
                ps.setString(1, name);
                try (ResultSet rs = ps.executeQuery()) {
                    rs.next();
                    assertThat(rs.getLong(1)).as("scratch schema dropped").isZero();
                }
            }
        }
    }

    private static Connection connect() throws Exception {
        TestDatabase.Settings s = TestDatabase.settings();
        Properties props = new Properties();
        props.setProperty("user", s.username());
        props.setProperty("password", s.password());
        props.setProperty("connectTimeout", "10");
        props.setProperty("loginTimeout", "10");
        Connection c = DriverManager.getConnection(s.url(), props);
        try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery("SELECT current_database()")) {
            rs.next();
            assertThat(rs.getString(1)).isEqualTo(s.databaseName());
        } catch (Throwable e) {
            c.close();
            throw e;
        }
        return c;
    }

    private static void exec(Connection c, String sql, Object... args) throws Exception {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                ps.setObject(i + 1, args[i]);
            }
            ps.execute();
        }
    }
}
