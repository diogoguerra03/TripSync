package com.tripsync.testsupport;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.opentest4j.AssertionFailedError;

/** Database-free and Docker-free: exercises the local-mode guard and the source selection logic. */
class TestDatabaseGuardTest {

    @ParameterizedTest
    @ValueSource(strings = {
        "jdbc:postgresql://localhost/tripsync_test",
        "jdbc:postgresql://localhost:5432/tripsync_test",
        "jdbc:postgresql://db.example.internal:6543/tripsync_test",
        "jdbc:postgresql://127.0.0.1:5432/tripsync_test",
        "jdbc:postgresql://[::1]:5432/tripsync_test",
        "jdbc:postgresql://localhost:5432/tripsync_test?sslmode=require",
        "jdbc:postgresql://localhost/tripsync_test?connectTimeout=5&applicationName=tests"})
    void acceptsOnlyTheTestDatabase(String url) {
        assertThatCode(() -> TestDatabase.requireTestDatabaseUrl(url)).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "jdbc:postgresql://localhost:5432/tripsync_dev",
        "jdbc:postgresql://localhost:5432/tripsync",
        "jdbc:postgresql://localhost:5432/postgres",
        "jdbc:postgresql://localhost:5432/TRIPSYNC_TEST",
        "jdbc:postgresql://localhost:5432/tripsync_test2",
        "jdbc:postgresql://localhost:5432/tripsync_test/other",
        "jdbc:postgresql://localhost:5432/tripsync_test/",
        "jdbc:postgresql://localhost:5432/",
        "jdbc:postgresql://localhost:5432",
        "jdbc:postgresql://localhost",
        "jdbc:postgresql://localhost:5432/tripsync_test;x=1",
        "jdbc:postgresql://host1:5432,host2:5432/tripsync_test",
        "jdbc:postgresql://host1,host2/tripsync_test",
        "jdbc:postgresql://user:secret@localhost:5432/tripsync_test",
        "jdbc:postgresql://localhost:5432/tripsync_dev?x=/tripsync_test",
        "jdbc:postgresql://localhost:5432/tripsync_test?PGDBNAME=tripsync_dev",
        "jdbc:postgresql://localhost:5432/tripsync_test?dbname=tripsync_dev",
        "jdbc:postgresql://localhost:5432/tripsync_test?currentSchema=public",
        "jdbc:postgresql://localhost:5432/tripsync_test?user=admin",
        "jdbc:postgresql://localhost:5432/tripsync_test?password=x",
        "jdbc:postgresql://localhost:5432/tripsync_test?sslmode=require&PGHOST=other",
        "jdbc:postgresql://localhost:5432/tripsync_test#tripsync_dev",
        "jdbc:postgresql://localhost:5432/tripsync_test\n",
        "jdbc:mysql://localhost:3306/tripsync_test",
        "postgresql://localhost:5432/tripsync_test",
        "tripsync_test",
        ""})
    void refusesEverythingElseWithoutEchoingTheUrl(String url) {
        assertThatThrownBy(() -> TestDatabase.requireTestDatabaseUrl(url))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Refusing to run")
                .message().doesNotContain("secret");
    }

    @Test
    void wrongDatabaseIsRefusedBeforeAnyConnectionOrContainer() {
        AtomicBoolean dockerAsked = new AtomicBoolean();
        Map<String, String> env = Map.of(
                "TRIPSYNC_TEST_DB_URL", "jdbc:postgresql://localhost:5432/tripsync_dev",
                "TRIPSYNC_TEST_DB_USER", "u", "TRIPSYNC_TEST_DB_PASSWORD", "hunter2");

        // If this tried to connect it would fail with "Cannot connect"; the guard message proves it did not.
        assertThatThrownBy(() -> TestDatabase.resolve(env::get, () -> {
            dockerAsked.set(true);
            return true;
        }, () -> null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Refusing to run")
                .message().doesNotContain("hunter2", "tripsync_dev");
        assertThat(dockerAsked).isFalse();
    }

    @Test
    void localUrlWithoutUserIsRejectedBeforeConnecting() {
        Map<String, String> env = Map.of("TRIPSYNC_TEST_DB_URL", "jdbc:postgresql://localhost:5432/tripsync_test");
        assertThatThrownBy(() -> TestDatabase.resolve(env::get, () -> false, () -> null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("TRIPSYNC_TEST_DB_USER");
    }

    @Test
    void usesTestcontainersWhenNoLocalUrlAndDockerIsAvailable() {
        TestDatabase.Settings container = new TestDatabase.Settings("jdbc:postgresql://x/test", "u", "p", false);
        assertThat(TestDatabase.resolve(k -> null, () -> true, () -> container)).isSameAs(container);
    }

    @Test
    void noSourceMeansSkipUnlessRequired() {
        assertThat(TestDatabase.resolve(k -> null, () -> false, () -> null)).isNull();
        assertThat(TestDatabase.unavailableMessage()).contains("TRIPSYNC_TEST_DB_URL", "Docker");

        Map<String, String> required = Map.of("TRIPSYNC_TEST_DB_REQUIRED", "true");
        assertThatThrownBy(() -> TestDatabase.resolve(required::get, () -> false, () -> null))
                .isInstanceOf(AssertionFailedError.class)
                .hasMessageContaining("TRIPSYNC_TEST_DB_REQUIRED=true");
    }

    @Test
    void requiredFlagDoesNotAffectAvailableDatabases() {
        TestDatabase.Settings container = new TestDatabase.Settings("jdbc:postgresql://x/test", "u", "p", false);
        Map<String, String> required = Map.of("TRIPSYNC_TEST_DB_REQUIRED", "true");
        assertThat(TestDatabase.resolve(required::get, () -> true, () -> container)).isSameAs(container);
    }

    @Test
    void settingsToStringNeverContainsUrlOrPassword() {
        TestDatabase.Settings s = new TestDatabase.Settings("jdbc:postgresql://h/tripsync_test", "user", "hunter2", true);
        assertThat(s.toString()).doesNotContain("hunter2", "jdbc:", "user");
    }

    @ParameterizedTest
    @ValueSource(strings = {"v3_scratch_0123456789ab", "v4_scratch_ffffffffffff", "v5_scratch_000000000000",
        "v6_scratch_abcdef012345", "v7_scratch_abcdef012345", "v8_scratch_abcdef012345", "v9_scratch_abcdef012345",
        "v10_scratch_0123456789ab", "v11_scratch_0123456789ab", "v12_scratch_0123456789ab",
        "v13_scratch_0123456789ab", "v14_scratch_0123456789ab", "v15_scratch_0123456789ab",
        "v16_scratch_0123456789ab", "v17_scratch_0123456789ab", "v18_scratch_0123456789ab"})
    void scratchSchemaNamesAreAcceptedOnlyWithTheKnownPrefixes(String name) {
        assertThat(TestDatabase.isScratchSchemaName(name)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"public", "v6_scratch_", "v6_scratch_0123456789a", "v6_scratch_0123456789abc",
        "v6_scratch_0123456789AB", "v19_scratch_0123456789ab", "v100_scratch_0123456789ab",
        "v1_scratch_0123456789ab", "v2_scratch_0123456789ab", "V6_scratch_0123456789ab",
        "v6_scratch_0123456789ab;drop", "v6_scratch_0123456789ab\n", " v6_scratch_0123456789ab",
        "x_v6_scratch_0123456789ab", ""})
    void otherSchemaNamesAreRefused(String name) {
        assertThat(TestDatabase.isScratchSchemaName(name)).isFalse();
        assertThat(TestDatabase.isScratchSchemaName(null)).isFalse();
    }

    @Test
    void databaseNameIsReadFromTheJdbcUrl() {
        assertThat(new TestDatabase.Settings("jdbc:postgresql://localhost:5432/tripsync_test?sslmode=require", "u", "p", true)
                .databaseName()).isEqualTo("tripsync_test");
        assertThat(new TestDatabase.Settings("jdbc:postgresql://localhost:32768/test?loginTimeout=2", "u", "p", false)
                .databaseName()).isEqualTo("test");
        assertThat(new TestDatabase.Settings("jdbc:postgresql://[::1]/db", "u", "p", false).databaseName()).isEqualTo("db");
        assertThat(new TestDatabase.Settings("garbage", "u", "p", false).databaseName()).isNull();
    }
}
