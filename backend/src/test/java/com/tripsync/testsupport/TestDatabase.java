package com.tripsync.testsupport;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Properties;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.extension.ConditionEvaluationResult;
import org.junit.jupiter.api.extension.ExecutionCondition;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.opentest4j.AssertionFailedError;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Chooses the PostgreSQL used by @Tag("db") tests. In order:
 *
 * <ol>
 *   <li>LOCAL (explicit opt-in): TRIPSYNC_TEST_DB_URL (+ TRIPSYNC_TEST_DB_USER, TRIPSYNC_TEST_DB_PASSWORD).
 *       Each is read from the environment or from a -D system property (system property wins).
 *       The URL must be exactly jdbc:postgresql://host[:port]/tripsync_test[?params]; anything else is
 *       refused before a connection is opened, and after connecting `SELECT current_database()` must
 *       also return tripsync_test. You create that empty database yourself; tests never create or drop
 *       databases and never run Flyway clean. They run Flyway migrate (the app's own migrations) and clean up
 *       only the rows they inserted, so the database can be shared and re-used. The single exception is the
 *       migration and schema tests (TripMembersMigrationTest, InvitationsMigrationTest, InvitationSendsMigrationTest,
 *       UsernamesMigrationTest, UsernamesSchemaTest, InvitationUserBindingMigrationTest, ActivitiesMigrationTest,
 *       ActivitiesSchemaTest, ActivityLocationMigrationTest, TripCoverMigrationTest, ExpenseMigrationTest,
 *       ExpenseAllocationTest, SettlementMigrationTest), which create and drop (CASCADE) scratch schemas named
 *       v3_scratch_ .. v14_scratch_ +
 *       12 random hex digits (see isScratchSchemaName), inside this same guarded database.</li>
 *   <li>Testcontainers postgres:17-alpine (same image as docker-compose.yml) when Docker is available.
 *       This is what CI uses.</li>
 *   <li>Otherwise the tests are skipped with a message. Set TRIPSYNC_TEST_DB_REQUIRED=true (env or -D)
 *       to turn that skip into a failure (use it in CI so missing Docker cannot silently pass).</li>
 * </ol>
 *
 * <p>Enable local mode for one PowerShell session:
 * <pre>
 *   $env:TRIPSYNC_TEST_DB_URL = "jdbc:postgresql://localhost:5432/tripsync_test"
 *   $env:TRIPSYNC_TEST_DB_USER = "..."; $env:TRIPSYNC_TEST_DB_PASSWORD = "..."
 *   mvnw.cmd -q test -Dtest=UserPersistenceTest
 * </pre>
 * The password is never logged and the URL is never echoed.
 */
public final class TestDatabase {

    public static final String REQUIRED_DATABASE = "tripsync_test";
    public static final String TESTCONTAINERS_IMAGE = "postgres:17-alpine";

    static final String URL = "TRIPSYNC_TEST_DB_URL";
    static final String USER = "TRIPSYNC_TEST_DB_USER";
    static final String PASSWORD = "TRIPSYNC_TEST_DB_PASSWORD";
    static final String REQUIRED = "TRIPSYNC_TEST_DB_REQUIRED";

    /** jdbc:postgresql://host[:port]/tripsync_test[?params]; no user-info, no extra hosts, no extra path. */
    private static final Pattern LOCAL_URL = Pattern.compile(
            "^jdbc:postgresql://(?<host>[A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\])(?::(?<port>[0-9]{1,5}))?"
                    + "/" + REQUIRED_DATABASE + "(?:\\?(?<query>[^#]*))?$");

    private static final Pattern URL_DATABASE = Pattern.compile("^jdbc:postgresql://[^/]+/([^?/#]+)");

    /** Query parameters that cannot redirect to another database/host/user. Anything else is refused. */
    private static final Set<String> ALLOWED_PARAMS = Set.of(
            "sslmode", "ssl", "connectTimeout", "socketTimeout", "loginTimeout", "tcpKeepAlive", "applicationName");

    private static Settings cached;
    private static boolean resolved;

    private TestDatabase() {
    }

    /** Connection settings; toString never reveals the URL or password. */
    public record Settings(String url, String username, String password, boolean local) {
        @Override
        public String toString() {
            return "Settings[" + (local ? "local" : "testcontainers") + ", url/password redacted]";
        }

        /** Database name taken from the JDBC URL path (what current_database() must return), or null. */
        public String databaseName() {
            Matcher m = URL_DATABASE.matcher(url);
            return m.find() ? m.group(1) : null;
        }
    }

    /** Skips (or, with TRIPSYNC_TEST_DB_REQUIRED=true, fails) a test class when no database is available. */
    public static final class Condition implements ExecutionCondition {
        @Override
        public ConditionEvaluationResult evaluateExecutionCondition(ExtensionContext context) {
            return settings() != null
                    ? ConditionEvaluationResult.enabled("test database available")
                    : ConditionEvaluationResult.disabled(unavailableMessage());
        }
    }

    /** Resolved once per JVM. Null when no database is available. Throws if local mode is misconfigured. */
    public static synchronized Settings settings() {
        if (!resolved) {
            cached = resolve(TestDatabase::setting, TestDatabase::dockerAvailable, TestDatabase::startContainer);
            resolved = true;
        }
        return cached;
    }

    public static void register(DynamicPropertyRegistry registry) {
        Settings s = settings();
        registry.add("spring.datasource.url", s::url);
        registry.add("spring.datasource.username", s::username);
        registry.add("spring.datasource.password", s::password);
        // Flyway has its own connection settings; without these an env var such as SPRING_FLYWAY_URL
        // could point the migrations (and so DDL) at a different database than the guarded one.
        registry.add("spring.flyway.url", s::url);
        registry.add("spring.flyway.user", s::username);
        registry.add("spring.flyway.password", s::password);
    }

    private static final Pattern SCRATCH_SCHEMA = Pattern.compile("^v(?:[3-9]|1[0-4])_scratch_[0-9a-f]{12}$");

    /** The only schema names tests may create and drop (CASCADE): v3..v14_scratch_ + 12 lower-case hex digits. */
    public static boolean isScratchSchemaName(String name) {
        return name != null && SCRATCH_SCHEMA.matcher(name).matches();
    }

    // ---- selection (parameterised so it can be unit-tested without Docker or a database)

    static Settings resolve(Function<String, String> lookup, BooleanSupplier dockerAvailable,
            Supplier<Settings> startContainer) {
        String url = lookup.apply(URL);
        if (url != null) {
            requireTestDatabaseUrl(url); // throws before any connection is attempted
            String user = lookup.apply(USER);
            if (user == null) {
                throw new IllegalStateException(USER + " must be set when " + URL + " is set");
            }
            String password = lookup.apply(PASSWORD);
            Settings local = new Settings(url, user, password == null ? "" : password, true);
            verifyCurrentDatabase(local);
            return local;
        }
        if (dockerAvailable.getAsBoolean()) {
            return startContainer.get();
        }
        if ("true".equalsIgnoreCase(lookup.apply(REQUIRED))) {
            throw new AssertionFailedError(unavailableMessage() + " (" + REQUIRED + "=true, so this is a failure)");
        }
        return null;
    }

    static String unavailableMessage() {
        return "No test database: set " + URL + "/" + USER + "/" + PASSWORD + " for a local " + REQUIRED_DATABASE
                + " database, or make Docker available for Testcontainers. Skipping @Tag(\"db\") tests.";
    }

    // ---- local-mode safety guard

    /** Accepts only jdbc:postgresql://host[:port]/tripsync_test[?whitelisted params]. Never echoes the URL. */
    static void requireTestDatabaseUrl(String url) {
        Matcher m = LOCAL_URL.matcher(url);
        if (!m.matches()) {
            throw new IllegalStateException("Refusing to run: " + URL + " must look like "
                    + "jdbc:postgresql://host[:port]/" + REQUIRED_DATABASE + "[?params] "
                    + "(one host, database name exactly '" + REQUIRED_DATABASE + "', no credentials in the URL)");
        }
        String query = m.group("query");
        if (query != null && !query.isEmpty()) {
            for (String pair : query.split("&", -1)) {
                String key = pair.contains("=") ? pair.substring(0, pair.indexOf('=')) : pair;
                if (!ALLOWED_PARAMS.contains(key)) {
                    throw new IllegalStateException("Refusing to run: JDBC URL parameter '" + key
                            + "' is not allowed for the test database (allowed: " + ALLOWED_PARAMS + ")");
                }
            }
        }
    }

    /** Second line of defence, still before Flyway/Hibernate: ask the server which database we are on. */
    private static void verifyCurrentDatabase(Settings s) {
        Properties props = new Properties();
        props.setProperty("user", s.username());
        props.setProperty("password", s.password());
        props.setProperty("connectTimeout", "10");
        props.setProperty("loginTimeout", "10");
        try (Connection c = DriverManager.getConnection(s.url(), props);
                Statement st = c.createStatement();
                ResultSet rs = st.executeQuery("SELECT current_database()")) {
            rs.next();
            if (!REQUIRED_DATABASE.equals(rs.getString(1))) {
                throw new IllegalStateException("Refusing to run: connected database is not '" + REQUIRED_DATABASE + "'");
            }
        } catch (SQLException e) {
            // pgjdbc messages can contain host details; report only the SQLSTATE.
            throw new IllegalStateException("Cannot connect to the local test database '" + REQUIRED_DATABASE
                    + "' (SQLSTATE " + e.getSQLState() + "). Create it first and check the user/password.");
        }
    }

    // ---- Testcontainers

    private static boolean dockerAvailable() {
        try {
            return DockerClientFactory.instance().isDockerAvailable();
        } catch (Throwable t) {
            return false;
        }
    }

    private static Settings startContainer() {
        PostgreSQLContainer container = new PostgreSQLContainer(TESTCONTAINERS_IMAGE);
        container.start(); // stopped by Testcontainers' Ryuk when the JVM exits
        return new Settings(container.getJdbcUrl(), container.getUsername(), container.getPassword(), false);
    }

    private static String setting(String name) {
        String value = System.getProperty(name);
        if (value == null || value.isBlank()) {
            value = System.getenv(name);
        }
        return value == null || value.isBlank() ? null : value;
    }
}
