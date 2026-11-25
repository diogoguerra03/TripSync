package com.tripsync.user;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.testsupport.ScratchSchema;
import com.tripsync.testsupport.TestDatabase;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * The V6 constraints and unique index on a throwaway schema (v6_scratch_ + 12 random hex digits, migrated to
 * the latest version from the classpath files, created and dropped by this test inside the guarded test
 * database, see {@link TestDatabase}). It does not touch the shared public schema, so it does not depend on its
 * Flyway history. The same {@link UsernameCorpus} as the Java rules test is run against the CHECK constraints.
 */
@Tag("db")
@ExtendWith(TestDatabase.Condition.class)
class UsernamesSchemaTest {

    private static final String FORMAT_CHECK = "users_username_format_check";
    private static final String LENGTH_CHECK = "users_username_length_check";
    private static final String CHANGED_CHECK = "users_username_changed_check";

    private static final java.util.regex.Pattern FORMAT = java.util.regex.Pattern.compile("[a-z0-9]+([._][a-z0-9]+)*");
    private static final java.util.regex.Pattern LETTER = java.util.regex.Pattern.compile("[a-z]");

    private static ScratchSchema schema;

    @BeforeAll
    static void migrate() throws Exception {
        schema = ScratchSchema.create("v6_scratch_");
        assertThat(schema.flyway(null).migrate().success).isTrue();
    }

    @AfterAll
    static void drop() throws Exception {
        if (schema != null) {
            schema.close();
        }
    }

    static List<UsernameCorpus.Sample> corpus() {
        return UsernameCorpus.ALL;
    }

    private static SQLException failure(Connection c, String sql, Object... args) throws Exception {
        try (PreparedStatement ps = c.prepareStatement(sql)) {
            for (int i = 0; i < args.length; i++) {
                ps.setObject(i + 1, args[i]);
            }
            ps.execute();
            return null;
        } catch (SQLException e) {
            return e;
        }
    }

    private static UUID insertUser(String username) throws Exception {
        UUID id = UUID.randomUUID();
        schema.exec("INSERT INTO users (id, email, display_name, username) VALUES (?, ?, 'U', ?)",
                id, id + "@example.com", username);
        return id;
    }

    private static SQLException tryInsert(String username) throws Exception {
        UUID id = UUID.randomUUID();
        return failure(schema.connection(), "INSERT INTO users (id, email, display_name, username) VALUES (?, ?, 'U', ?)",
                id, id + "@example.com", username);
    }

    // ---- shape

    @Test
    void usernameColumnsHaveTheExpectedTypesAndAreNullable() throws Exception {
        List<Map<String, Object>> columns = schema.query("""
                SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
                FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'users'
                ORDER BY ordinal_position
                """);
        assertThat(columns).extracting(c -> c.get("column_name")).containsExactly(
                "id", "email", "display_name", "created_at", "updated_at", "username", "username_changed_at");
        Map<String, Object> username = columns.get(5);
        assertThat(username).containsEntry("data_type", "character varying").containsEntry("character_maximum_length", 30)
                .containsEntry("is_nullable", "YES").containsEntry("column_default", null);
        Map<String, Object> changedAt = columns.get(6);
        assertThat(changedAt).containsEntry("data_type", "timestamp with time zone").containsEntry("is_nullable", "YES")
                .containsEntry("column_default", null);
    }

    @Test
    void checkConstraintsExistAndAreValidated() throws Exception {
        List<Map<String, Object>> checks = schema.query("""
                SELECT conname, contype, convalidated, pg_get_constraintdef(oid) AS def
                FROM pg_constraint WHERE conrelid = 'users'::regclass AND conname LIKE 'users_username%'
                ORDER BY conname
                """);
        assertThat(checks).extracting(r -> r.get("conname")).containsExactly(CHANGED_CHECK, FORMAT_CHECK, LENGTH_CHECK);
        assertThat(checks).allSatisfy(r -> assertThat(r).containsEntry("contype", "c").containsEntry("convalidated", true));
        assertThat(checks.get(0).get("def").toString()).contains("username_changed_at IS NULL").contains("username IS NOT NULL");
        assertThat(checks.get(1).get("def").toString()).contains("^[a-z0-9]+([._][a-z0-9]+)*$").contains("[a-z]");
        assertThat(checks.get(2).get("def").toString()).contains("char_length").contains("3").contains("30");
    }

    @Test
    void uniqueIndexOnUsernameExists() throws Exception {
        List<Map<String, Object>> idx = schema.query("""
                SELECT i.indisunique, i.indisvalid, i.indpred IS NULL AS not_partial, i.indnatts,
                       a.attname, am.amname, pg_get_indexdef(i.indexrelid) AS def
                FROM pg_index i
                JOIN pg_class c ON c.oid = i.indexrelid
                JOIN pg_am am ON am.oid = c.relam
                JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
                WHERE c.relname = 'users_username_key' AND c.relnamespace = current_schema()::regnamespace
                  AND i.indrelid = 'users'::regclass
                """);
        assertThat(idx).singleElement().satisfies(r -> {
            assertThat(r).containsEntry("indisunique", true).containsEntry("indisvalid", true)
                    .containsEntry("not_partial", true).containsEntry("attname", "username").containsEntry("amname", "btree");
            assertThat(((Number) r.get("indnatts")).intValue()).isEqualTo(1);
            assertThat(r.get("def").toString()).contains("UNIQUE").contains("(username)");
        });
    }

    // ---- shared corpus: Java rules == database CHECKs

    @ParameterizedTest
    @MethodSource("corpus")
    void databaseChecksAgreeWithTheJavaRulesOnTheSharedCorpus(UsernameCorpus.Sample sample) throws Exception {
        SQLException inserted = tryInsert(sample.value());
        if (sample.valid()) {
            assertThat((Throwable) inserted).as(sample.toString()).isNull();
            assertThat(Usernames.isCanonical(sample.value())).isTrue();
        } else {
            assertThat((Throwable) inserted).as(sample.toString()).isNotNull();
            assertThat(Usernames.isCanonical(sample.value())).isFalse();
            // PostgreSQL order of evaluation: the VARCHAR(30) length coercion happens at assignment, BEFORE any CHECK
            // runs, so more than 30 characters (counted as code points, like the Java rules) fail with 22001 and no
            // CHECK is reached (this includes values that ALSO have illegal characters, e.g. 31 x 'e acute'). The
            // CHECKs only see values of at most 30 characters: users_username_length_check can then only fail for
            // the lower bound, users_username_format_check for everything else.
            int codePoints = sample.value().codePointCount(0, sample.value().length());
            if (codePoints > 30) {
                assertThat(inserted.getSQLState()).as(sample.toString()).isEqualTo("22001");
                assertThat(inserted.getMessage()).contains("value too long for type character varying(30)");
            } else {
                // expected violated CHECKs from an independent implementation (java.util.regex, matches() = whole string)
                Set<String> expected = new TreeSet<>();
                if (!FORMAT.matcher(sample.value()).matches() || !LETTER.matcher(sample.value()).find()) {
                    expected.add(FORMAT_CHECK);
                }
                if (codePoints < 3) {
                    expected.add(LENGTH_CHECK);
                }
                assertThat(expected).as(sample.toString()).isNotEmpty();
                assertThat(inserted.getSQLState()).as(sample.toString()).isEqualTo("23514");
                if (expected.size() == 1) {
                    assertThat(inserted.getMessage()).as(sample.toString()).contains(expected.iterator().next());
                } else {
                    // several CHECKs fail (for example '' or '-'): PostgreSQL reports the first one it evaluates, so
                    // only the state is exact and the name must be one of the failing constraints
                    assertThat(inserted.getMessage()).as(sample.toString()).containsAnyOf(expected.toArray(String[]::new));
                }
            }
        }
    }

    @Test
    void updatesAreCheckedLikeInserts() throws Exception {
        UUID id = insertUser(null);
        assertThat(failure(schema.connection(), "UPDATE users SET username = ? WHERE id = ?", "Bad", id).getSQLState())
                .isEqualTo("23514");
        assertThat((Throwable) failure(schema.connection(), "UPDATE users SET username = ? WHERE id = ?", "ok.name", id)).isNull();
        assertThat(failure(schema.connection(), "UPDATE users SET username = ? WHERE id = ?", "ab", id).getSQLState())
                .isEqualTo("23514");
        assertThat(schema.query("SELECT username FROM users WHERE id = '" + id + "'"))
                .singleElement().satisfies(r -> assertThat(r).containsEntry("username", "ok.name"));
    }

    @Test
    void everyBmpCodePointIsDecidedByThePostgresRegexExactlyLikeTheJavaRules() throws Exception {
        // 'ab' + one code point + 'c': which single characters does the database accept in the middle of a name?
        Set<Integer> dbFormat = new TreeSet<>();
        Set<Integer> dbLetter = new TreeSet<>();
        for (Map<String, Object> r : schema.query("""
                SELECT cp FROM generate_series(1, 65535) cp
                WHERE cp NOT BETWEEN 55296 AND 57343
                  AND ('ab' || chr(cp) || 'c') ~ '^[a-z0-9]+([._][a-z0-9]+)*$'
                """)) {
            dbFormat.add(((Number) r.get("cp")).intValue());
        }
        for (Map<String, Object> r : schema.query("""
                SELECT cp FROM generate_series(1, 65535) cp
                WHERE cp NOT BETWEEN 55296 AND 57343 AND ('11' || chr(cp) || '11') ~ '[a-z]'
                """)) {
            dbLetter.add(((Number) r.get("cp")).intValue());
        }
        Set<Integer> javaFormat = new TreeSet<>();
        Set<Integer> javaLetter = new TreeSet<>();
        for (int cp = 1; cp <= 0xFFFF; cp++) {
            if (cp >= 0xD800 && cp <= 0xDFFF) {
                continue;
            }
            if (Usernames.isCanonical("ab" + (char) cp + "c")) {
                javaFormat.add(cp);
            }
            if (Usernames.check("11" + (char) cp + "11").isEmpty() || cp >= 'a' && cp <= 'z') {
                javaLetter.add(cp);
            }
        }
        Set<Integer> expectedFormat = new TreeSet<>();
        for (int cp = 'a'; cp <= 'z'; cp++) {
            expectedFormat.add(cp);
        }
        for (int cp = '0'; cp <= '9'; cp++) {
            expectedFormat.add(cp);
        }
        expectedFormat.add((int) '.');
        expectedFormat.add((int) '_');
        assertThat(dbFormat).isEqualTo(expectedFormat);
        assertThat(javaFormat).isEqualTo(expectedFormat);
        Set<Integer> letters = new TreeSet<>();
        for (int cp = 'a'; cp <= 'z'; cp++) {
            letters.add(cp);
        }
        assertThat(dbLetter).isEqualTo(letters);
        assertThat(javaLetter).isEqualTo(letters);
    }

    // ---- named behaviours

    @Test
    void validUsernamesAreStoredAsIs() throws Exception {
        UUID id = insertUser("diogo.guerra_9");
        assertThat(schema.query("SELECT username, username_changed_at FROM users WHERE id = '" + id + "'"))
                .singleElement().satisfies(r -> assertThat(r).containsEntry("username", "diogo.guerra_9")
                        .containsEntry("username_changed_at", null));
    }

    @Test
    void uppercaseIsRejectedByTheFormatCheckBeforeUniquenessCanMatter() throws Exception {
        insertUser("lowercase.only");
        SQLException e = tryInsert("Lowercase.Only");
        assertThat(e.getSQLState()).isEqualTo("23514");
        assertThat(e.getMessage()).contains(FORMAT_CHECK);
        assertThat(tryInsert("LOWERCASE.ONLY").getMessage()).contains(FORMAT_CHECK);
    }

    @Test
    void duplicateUsernameFailsOnTheUniqueIndex() throws Exception {
        insertUser("taken.name");
        SQLException e = tryInsert("taken.name");
        assertThat(e.getSQLState()).isEqualTo("23505");
        assertThat(e.getMessage()).contains("users_username_key");
        UUID other = insertUser(null);
        SQLException viaUpdate = failure(schema.connection(), "UPDATE users SET username = 'taken.name' WHERE id = ?", other);
        assertThat(viaUpdate.getSQLState()).isEqualTo("23505");
        assertThat(viaUpdate.getMessage()).contains("users_username_key");
    }

    @Test
    void trailingNewlineIsRejectedByTheFormatCheck() throws Exception {
        for (String v : new String[] {"abc\n", "abc\r\n", "abc\r", "a\nbc"}) {
            SQLException e = tryInsert(v);
            assertThat(e.getSQLState()).isEqualTo("23514");
            assertThat(e.getMessage()).contains(FORMAT_CHECK);
        }
    }

    @Test
    void tooShortFailsTheLengthCheckAndTooLongFailsTheColumnType() throws Exception {
        // lower bound: only users_username_length_check can reject these (they match the format rules)
        for (String v : new String[] {"ab", "a"}) {
            SQLException tooShort = tryInsert(v);
            assertThat(tooShort.getSQLState()).as(v).isEqualTo("23514");
            assertThat(tooShort.getMessage()).as(v).contains(LENGTH_CHECK);
        }
        // '' fails both CHECKs: only the state is exact
        assertThat(tryInsert("").getSQLState()).isEqualTo("23514");
        // upper bound: the VARCHAR(30) coercion rejects first (22001), the length CHECK is never reached
        for (int n : new int[] {31, 100}) {
            SQLException tooLong = tryInsert("a".repeat(n));
            assertThat(tooLong.getSQLState()).as("length " + n).isEqualTo("22001");
            assertThat(tooLong.getMessage()).doesNotContain(LENGTH_CHECK).contains("character varying(30)");
        }
        // upper boundary that is still valid: exactly 30 characters. A value unique to this test run is used on purpose:
        // "a" x 30 is already a valid sample of the shared corpus, which the parameterized test inserts into this same
        // schema, so reusing it here would depend on test order and collide on users_username_key.
        String boundary = "b" + UUID.randomUUID().toString().replace("-", "").substring(0, 29);
        assertThat(boundary).hasSize(30);
        assertThat(Usernames.isCanonical(boundary)).isTrue();
        assertThat((Throwable) tryInsert(boundary)).isNull();
    }

    @Test
    void manyUsersWithoutUsernameAreAllowed() throws Exception {
        long before = schema.count("users WHERE username IS NULL");
        insertUser(null);
        insertUser(null);
        UUID legacyStyle = UUID.randomUUID();
        // what pre-V6 code does: no username column mentioned
        schema.exec("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Old')", legacyStyle, legacyStyle + "@example.com");
        assertThat(schema.count("users WHERE username IS NULL")).isEqualTo(before + 3);
        assertThat(schema.query("SELECT username, username_changed_at FROM users WHERE id = '" + legacyStyle + "'"))
                .singleElement().satisfies(r -> assertThat(r).containsEntry("username", null)
                        .containsEntry("username_changed_at", null));
    }

    @Test
    void changedAtRequiresAUsername() throws Exception {
        UUID id = UUID.randomUUID();
        SQLException noName = failure(schema.connection(),
                "INSERT INTO users (id, email, display_name, username, username_changed_at) VALUES (?, ?, 'U', NULL, now())",
                id, id + "@example.com");
        assertThat(noName.getSQLState()).isEqualTo("23514");
        assertThat(noName.getMessage()).contains(CHANGED_CHECK);

        assertThat((Throwable) failure(schema.connection(),
                "INSERT INTO users (id, email, display_name, username, username_changed_at) VALUES (?, ?, 'U', 'with.change', ?)",
                id, id + "@example.com", java.sql.Timestamp.from(Instant.parse("2026-01-02T03:04:05Z")))).isNull();

        SQLException clearName = failure(schema.connection(), "UPDATE users SET username = NULL WHERE id = ?", id);
        assertThat(clearName.getSQLState()).isEqualTo("23514");
        assertThat(clearName.getMessage()).contains(CHANGED_CHECK);
        // clearing both together is fine
        assertThat((Throwable) failure(schema.connection(),
                "UPDATE users SET username = NULL, username_changed_at = NULL WHERE id = ?", id)).isNull();
    }

    // ---- concurrency at the index level only (the claim race itself belongs to B2)

    @Test
    void concurrentInsertsOfTheSameUsernameLetExactlyOneWin() throws Exception {
        for (int round = 0; round < 3; round++) {
            String name = "race.round" + round;
            try (Connection a = schema.newConnection(); Connection b = schema.newConnection();
                    ExecutorService pool = Executors.newFixedThreadPool(2)) {
                CyclicBarrier barrier = new CyclicBarrier(2);
                Future<String> fa = pool.submit(racer(a, name, barrier));
                Future<String> fb = pool.submit(racer(b, name, barrier));
                List<String> outcomes = List.of(fa.get(30, TimeUnit.SECONDS), fb.get(30, TimeUnit.SECONDS));
                assertThat(outcomes).containsExactlyInAnyOrder("ok", "23505");
            }
            assertThat(schema.count("users WHERE username = '" + name + "'")).isEqualTo(1);
        }
    }

    private static Callable<String> racer(Connection c, String username, CyclicBarrier barrier) {
        return () -> {
            c.setAutoCommit(false);
            failure(c, "SET LOCAL statement_timeout = 20000");
            barrier.await(10, TimeUnit.SECONDS);
            UUID id = UUID.randomUUID();
            SQLException e = failure(c, "INSERT INTO users (id, email, display_name, username) VALUES (?, ?, 'U', ?)",
                    id, id + "@example.com", username);
            if (e == null) {
                c.commit();
                return "ok";
            }
            c.rollback();
            return e.getSQLState();
        };
    }

    @Test
    void secondWriterWaitsForTheFirstOneAndFailsOnlyIfItCommits() throws Exception {
        for (boolean firstCommits : new boolean[] {true, false}) {
            String name = firstCommits ? "wait.commit" : "wait.rollback";
            try (Connection a = schema.newConnection(); Connection b = schema.newConnection();
                    ExecutorService pool = Executors.newSingleThreadExecutor()) {
                a.setAutoCommit(false);
                b.setAutoCommit(false);
                failure(b, "SET LOCAL statement_timeout = 20000");
                failure(b, "SET LOCAL application_name = 'v6_waiter'");
                UUID ida = UUID.randomUUID();
                UUID idb = UUID.randomUUID();
                assertThat((Throwable) failure(a, "INSERT INTO users (id, email, display_name, username) VALUES (?, ?, 'U', ?)",
                        ida, ida + "@example.com", name)).isNull(); // uncommitted index entry

                Future<SQLException> second = pool.submit(() -> failure(b,
                        "INSERT INTO users (id, email, display_name, username) VALUES (?, ?, 'U', ?)",
                        idb, idb + "@example.com", name));
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(15);
                while (schema.count("pg_stat_activity WHERE application_name = 'v6_waiter' AND wait_event_type = 'Lock'") == 0) {
                    assertThat(System.nanoTime()).as("second writer must block on the first one").isLessThan(deadline);
                    assertThat(second.isDone()).as("second writer must not finish while the first is open").isFalse();
                    Thread.sleep(25);
                }
                if (firstCommits) {
                    a.commit();
                    SQLException e = second.get(20, TimeUnit.SECONDS);
                    assertThat((Throwable) e).isNotNull();
                    assertThat(e.getSQLState()).isEqualTo("23505");
                    assertThat(e.getMessage()).contains("users_username_key");
                    b.rollback();
                } else {
                    a.rollback();
                    assertThat((Throwable) second.get(20, TimeUnit.SECONDS)).isNull();
                    b.commit();
                }
            }
            assertThat(schema.count("users WHERE username = '" + name + "'")).isEqualTo(1);
        }
    }
}
