package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.tripsync.testsupport.TestDatabase;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Real PostgreSQL: Flyway migrate (V1) + Hibernate ddl-auto=validate + repository + service.
 * Database source and safety guard: see {@link TestDatabase}. Skipped when no database is available
 * (failed instead with TRIPSYNC_TEST_DB_REQUIRED=true). Never drops or truncates anything: every test
 * uses random ids and deletes only the rows it created.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
@SpringBootTest(properties = {
        "tripsync.auth.supabase-url=https://test-project.supabase.co",
        "spring.jpa.hibernate.ddl-auto=validate",
        "spring.flyway.enabled=true",
        "spring.flyway.clean-disabled=true",
        "spring.config.import=" // do not load the repo-root .env
})
class UserPersistenceTest {

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        TestDatabase.register(registry);
    }

    @MockitoBean
    JwtDecoder jwtDecoder;

    @Autowired
    UserRepository repo;

    @Autowired
    UserService service;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    Environment env;

    @Autowired
    Flyway flyway;

    @Autowired
    TransactionTemplate tx;

    private final List<UUID> created = new ArrayList<>();

    private UUID newId() {
        UUID id = UUID.randomUUID();
        created.add(id);
        return id;
    }

    @AfterEach
    void deleteOnlyRowsCreatedByThisTest() {
        for (UUID id : created) {
            jdbc.update("DELETE FROM users WHERE id = ?", id);
        }
        created.clear();
    }

    private int count(UUID id) {
        return jdbc.queryForObject("SELECT count(*) FROM users WHERE id = ?", Integer.class, id);
    }

    // ---- schema / configuration

    @Test
    void connectedToTheExpectedDatabase() {
        String db = jdbc.queryForObject("SELECT current_database()", String.class);
        TestDatabase.Settings settings = TestDatabase.settings();
        // Testcontainers: the database the container was configured with (taken from its JDBC URL);
        // local mode: exactly the guarded name.
        String expected = settings.local() ? TestDatabase.REQUIRED_DATABASE : settings.databaseName();
        assertThat(expected).isNotBlank();
        assertThat(db).isEqualTo(expected);
        assertThat(db).isNotEqualTo("tripsync").isNotEqualTo("tripsync_dev");
        // Flyway must have used the same database as the application.
        assertThat(env.getProperty("spring.flyway.url")).isEqualTo(env.getProperty("spring.datasource.url"));
    }

    @Test
    void flywayMigratedAndCleanIsDisabledAndHibernateOnlyValidates() {
        assertThat(flyway.getConfiguration().isCleanDisabled()).isTrue();
        assertThat(env.getProperty("spring.jpa.hibernate.ddl-auto")).isEqualTo("validate");
        // Context start-up already ran Flyway and Hibernate's schema validation against the result.
        Integer applied = jdbc.queryForObject(
                "SELECT count(*) FROM flyway_schema_history WHERE version = '1' AND success", Integer.class);
        assertThat(applied).isEqualTo(1);
    }

    @Test
    void usersTableHasExpectedColumnsTypesNullabilityAndDefaults() {
        List<Map<String, Object>> columns = jdbc.queryForList("""
                SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
                FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'users'
                ORDER BY ordinal_position
                """);
        assertThat(columns).extracting(c -> c.get("column_name")).containsExactly(
                "id", "email", "display_name", "created_at", "updated_at", "username", "username_changed_at");
        assertThat(columns).extracting(c -> c.get("data_type")).containsExactly(
                "uuid", "character varying", "character varying",
                "timestamp with time zone", "timestamp with time zone", "character varying", "timestamp with time zone");
        assertThat(columns).extracting(c -> c.get("character_maximum_length"))
                .containsExactly(null, 320, 100, null, null, 30, null);
        assertThat(columns).extracting(c -> c.get("is_nullable"))
                .containsExactly("NO", "NO", "NO", "NO", "NO", "YES", "YES");
        assertThat(columns).extracting(c -> c.get("column_default"))
                .containsExactly(null, null, null, "now()", "now()", null, null);
    }

    @Test
    void idIsThePrimaryKeyAndEmailHasNoIndex() {
        List<String> pk = jdbc.queryForList("""
                SELECT kcu.column_name
                FROM information_schema.table_constraints tc
                JOIN information_schema.key_column_usage kcu
                  ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
                WHERE tc.table_schema = current_schema() AND tc.table_name = 'users'
                  AND tc.constraint_type = 'PRIMARY KEY'
                """, String.class);
        assertThat(pk).containsExactly("id");

        Integer emailIndexes = jdbc.queryForObject(
                "SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() "
                        + "AND tablename = 'users' AND indexdef ILIKE '%email%'", Integer.class);
        assertThat(emailIndexes).isZero();
        Integer constraints = jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.table_constraints WHERE table_schema = current_schema() "
                        + "AND table_name = 'users' AND constraint_type IN ('UNIQUE', 'FOREIGN KEY')", Integer.class);
        assertThat(constraints).isZero();
    }

    // ---- repository

    @Test
    void entityReadsNullUsernameForProvisionedUsersAndTheStoredOneWhenSet() {
        UUID id = newId();
        assertThat(repo.insertIfAbsent(id, "u@example.com", "U")).isEqualTo(1); // native INSERT, no username column
        User fresh = repo.findById(id).orElseThrow();
        assertThat(fresh.getUsername()).isNull();
        assertThat(fresh.getUsernameChangedAt()).isNull();

        jdbc.update("UPDATE users SET username = 'some.name', username_changed_at = TIMESTAMPTZ '2026-01-02T03:04:05Z' "
                + "WHERE id = ?", id);
        User claimed = tx.execute(status -> repo.findById(id).orElseThrow());
        assertThat(claimed.getUsername()).isEqualTo("some.name");
        assertThat(claimed.getUsernameChangedAt()).isEqualTo(Instant.parse("2026-01-02T03:04:05Z"));
    }

    @Test
    void insertIsIdempotentAndKeepsFirstRow() {
        UUID id = newId();
        assertThat(repo.insertIfAbsent(id, "a@example.com", "First")).isEqualTo(1);
        assertThat(repo.insertIfAbsent(id, "b@example.com", "Second")).isZero();

        User user = repo.findById(id).orElseThrow();
        assertThat(user.getDisplayName()).isEqualTo("First");
        assertThat(user.getEmail()).isEqualTo("a@example.com");
        assertThat(user.getCreatedAt()).isNotNull().isBeforeOrEqualTo(Instant.now().plusSeconds(5));
        assertThat(user.getUpdatedAt()).isEqualTo(user.getCreatedAt()); // same now() in one statement
        assertThat(count(id)).isEqualTo(1);
    }

    @Test
    void duplicateEmailsAreAllowed() {
        assertThat(repo.insertIfAbsent(newId(), "same@example.com", "A")).isEqualTo(1);
        assertThat(repo.insertIfAbsent(newId(), "same@example.com", "B")).isEqualTo(1);
    }

    @Test
    void updatesAreNoOpsWhenValueIsUnchangedOrRowMissing() {
        UUID id = newId();
        repo.insertIfAbsent(id, "a@example.com", "Name");
        assertThat(repo.updateEmail(id, "a@example.com")).isZero();
        assertThat(repo.updateDisplayName(id, "Name")).isZero();
        assertThat(repo.updateEmail(UUID.randomUUID(), "x@example.com")).isZero();
        assertThat(repo.updateDisplayName(UUID.randomUUID(), "X")).isZero();
        assertThat(repo.findById(id).orElseThrow().getUpdatedAt())
                .isEqualTo(repo.findById(id).orElseThrow().getCreatedAt());
    }

    @Test
    void modifyingQueriesInsideAnOuterTransactionDoNotLeaveAStaleEntity() {
        UUID id = newId();
        repo.insertIfAbsent(id, "a@example.com", "Before");

        tx.executeWithoutResult(status -> {
            assertThat(repo.findById(id).orElseThrow().getDisplayName()).isEqualTo("Before"); // now managed
            assertThat(repo.updateDisplayName(id, "After")).isEqualTo(1);
            assertThat(repo.findById(id).orElseThrow().getDisplayName()).isEqualTo("After");
            assertThat(repo.updateEmail(id, "b@example.com")).isEqualTo(1);
            assertThat(repo.findById(id).orElseThrow().getEmail()).isEqualTo("b@example.com");
        });
        assertThat(repo.findById(id).orElseThrow().getDisplayName()).isEqualTo("After");
    }

    // ---- service

    @Test
    void concurrentFirstProvisioningYieldsOneRowAndNoErrors() throws Exception {
        int threads = 16;
        UUID id = newId();
        CurrentIdentity who = TestUsers.identity(id, "race@example.com", Map.of("name", "Racer"));
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch go = new CountDownLatch(1);
        try {
            List<Future<User>> futures = new ArrayList<>();
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    assertTrue(go.await(30, TimeUnit.SECONDS), "start signal timed out");
                    return service.getOrProvision(who);
                }));
            }
            assertTrue(ready.await(30, TimeUnit.SECONDS), "worker threads did not all start within 30s");
            go.countDown();
            for (Future<User> f : futures) {
                User u = f.get(30, TimeUnit.SECONDS); // any exception or timeout fails the test
                assertThat(u.getId()).isEqualTo(id);
                assertThat(u.getDisplayName()).isEqualTo("Racer");
            }
        } finally {
            pool.shutdownNow();
            assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).as("executor terminated").isTrue();
        }
        assertThat(count(id)).isEqualTo(1);
    }

    @Test
    void getDoesNotOverwriteCustomNameAndSyncsEmail() {
        UUID id = newId();
        service.getOrProvision(TestUsers.identity(id, "old@example.com", Map.of("name", "Provider")));
        service.updateDisplayName(TestUsers.identity(id, "old@example.com", Map.of()), "Custom");

        User after = service.getOrProvision(
                TestUsers.identity(id, "new@example.com", Map.of("name", "Provider Again")));

        assertThat(after.getDisplayName()).isEqualTo("Custom");
        assertThat(after.getEmail()).isEqualTo("new@example.com");
        assertThat(count(id)).isEqualTo(1);
    }

    @Test
    void emailSyncMovesUpdatedAtOnlyWhenTheEmailChanges() {
        UUID id = newId();
        User first = service.getOrProvision(TestUsers.identity(id, "one@example.com", Map.of("name", "N")));

        User same = service.getOrProvision(TestUsers.identity(id, "one@example.com", Map.of("name", "N")));
        assertThat(same.getUpdatedAt()).isEqualTo(first.getUpdatedAt());

        User changed = service.getOrProvision(TestUsers.identity(id, "two@example.com", Map.of("name", "N")));
        assertThat(changed.getEmail()).isEqualTo("two@example.com");
        assertThat(changed.getUpdatedAt()).isAfter(first.getUpdatedAt());
        assertThat(changed.getCreatedAt()).isEqualTo(first.getCreatedAt());
    }

    @Test
    void updatedAtChangesOnlyWhenNameChanges() {
        UUID id = newId();
        CurrentIdentity who = TestUsers.identity(id, "u@example.com", Map.of("name", "Start"));
        User created = service.getOrProvision(who);

        User same = service.updateDisplayName(who, "Start");
        assertThat(same.getUpdatedAt()).isEqualTo(created.getUpdatedAt());

        User renamed = service.updateDisplayName(who, "Renamed");
        assertThat(renamed.getDisplayName()).isEqualTo("Renamed");
        assertThat(renamed.getUpdatedAt()).isAfter(created.getUpdatedAt());
        assertThat(repo.findById(id).orElseThrow().getDisplayName()).isEqualTo("Renamed");
        assertThat(repo.findById(id).orElseThrow().getCreatedAt()).isEqualTo(created.getCreatedAt());
    }

    @Test
    void patchBeforeAnyGetProvisionsRow() {
        UUID id = newId();
        User user = service.updateDisplayName(TestUsers.identity(id, "p@example.com", Map.of()), "Picked");
        assertThat(user.getDisplayName()).isEqualTo("Picked");
        assertThat(count(id)).isEqualTo(1);
    }

    @Test
    void unicodeNamesRoundTripAndHundredCodePointsFitVarchar100() {
        UUID id = newId();
        String hundredEmoji = NameSamples.GRINNING.repeat(100); // 100 code points, 200 UTF-16 units
        CurrentIdentity who = TestUsers.identity(id, "u@example.com", Map.of("name", hundredEmoji));

        assertThat(service.getOrProvision(who).getDisplayName()).isEqualTo(hundredEmoji);

        String family = NameSamples.FAMILY + " Família 李雷";
        assertThat(service.updateDisplayName(who, family).getDisplayName()).isEqualTo(family);
        assertThat(jdbc.queryForObject("SELECT display_name FROM users WHERE id = ?", String.class, id))
                .isEqualTo(family);
    }
}
