package com.tripsync.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ProductionConfigGuardTest {

    private static final String OK_URL = "jdbc:postgresql://db.example.com:5432/app?sslmode=verify-full";
    private static final String ORIGIN = "https://app.example.com";
    private static final String SUPABASE = "https://p.supabase.co";
    private static final String KEY = "sb_publishable_abcdefghijklmnop1234";

    private static List<String> check(String url, String user, String password, String cors) {
        return ProductionConfigGuard.check(url, user, password, cors, SUPABASE, KEY);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "  ", "http://p.supabase.co", "p.supabase.co"})
    void refusesAMissingOrInsecureSupabaseUrl(String url) {
        assertThat(ProductionConfigGuard.check(OK_URL, "u", "p", ORIGIN, url, KEY)).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "  ", "sb_secret_abcdefghijklmnop1234", "eyJhbGciOiJIUzI1NiJ9.x.y"})
    void refusesAMissingOrWrongKindOfSupabaseKey(String key) {
        assertThat(ProductionConfigGuard.check(OK_URL, "u", "p", ORIGIN, SUPABASE, key)).hasSize(1);
    }

    @Test
    void acceptsExternalDatabaseWithVerifiedTls() {
        assertThat(check(OK_URL, "u", "p", ORIGIN)).isEmpty();
        assertThat(check(OK_URL + "&sslrootcert=/certs/root.crt", "u", "p", ORIGIN + ", https://b.example.org:8443")).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"db", "localhost", "127.0.0.1", "postgres-main"})
    void acceptsPlaintextOnlyForInternalHosts(String host) {
        assertThat(check("jdbc:postgresql://" + host + ":5432/app?sslmode=disable", "u", "p", ORIGIN)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"db.example.com", "10.0.0.5", "203.0.113.7", "ep-1.eu-central-1.aws.neon.tech"})
    void refusesPlaintextToAnythingElse(String host) {
        assertThat(check("jdbc:postgresql://" + host + ":5432/app?sslmode=disable", "u", "p", ORIGIN))
                .singleElement().asString().contains("DB_SSL_MODE=disable");
    }

    @ParameterizedTest
    @ValueSource(strings = {"require", "verify-ca", "prefer", "allow", "REQUIRE", ""})
    void refusesTlsThatDoesNotVerifyTheServer(String mode) {
        assertThat(check("jdbc:postgresql://db.example.com/app?sslmode=" + mode, "u", "p", ORIGIN))
                .singleElement().asString().contains("DB_SSL_MODE must be verify-full");
    }

    @ParameterizedTest
    @ValueSource(strings = {"sslfactory=org.postgresql.ssl.NonValidatingFactory", "SSLFactory=x", "sslfactoryarg=file:/x",
            "sslhostnameverifier=com.example.AcceptAll"})
    void refusesJdbcOptionsThatCanDisableVerification(String option) {
        assertThat(check("jdbc:postgresql://db.example.com/app?sslmode=verify-full&" + option, "u", "p", ORIGIN))
                .hasSize(1).first().asString().contains("DB_JDBC_OPTIONS").doesNotContain("NonValidating");
    }

    @Test
    void acceptsAProviderCaFileOption() {
        assertThat(check("jdbc:postgresql://db.example.com:5432/app?sslmode=verify-full&sslrootcert=/etc/secrets/ca.pem",
                "u", "p", ORIGIN)).isEmpty();
    }

    private static List<String> withMigration(String url, String user, String password, String fwUrl, String fwUser,
            String fwPassword) {
        return ProductionConfigGuard.check(url, user, password, ORIGIN, SUPABASE, KEY, fwUrl, fwUser, fwPassword);
    }

    @Test
    void acceptsADifferentMigrationRoleOverTheSameVerifiedTls() {
        assertThat(withMigration(OK_URL, "tripsync_app", "p", OK_URL, "tripsync_migrator", "m")).isEmpty();
    }

    @Test
    void refusesTheProviderAdministratorForRuntimeAndForMigrations() {
        assertThat(withMigration(OK_URL, "avnadmin", "p", OK_URL, "tripsync_migrator", "m")).hasSize(1);
        assertThat(withMigration(OK_URL, "tripsync_app", "p", OK_URL, "AvnAdmin", "m")).hasSize(1).first().asString()
                .startsWith("migration connection:");
    }

    @Test
    void refusesAMigrationConnectionWithoutVerifiedTlsOrPassword() {
        List<String> problems = withMigration(OK_URL, "tripsync_app", "p",
                "jdbc:postgresql://db.example.com:5432/app?sslmode=require", "tripsync_migrator", " ");
        assertThat(problems).hasSize(2).allMatch(m -> m.startsWith("migration connection:"));
        assertThat(String.join(";", problems)).doesNotContain("db.example.com");
    }

    @Test
    void refusesMissingSslMode() {
        assertThat(check("jdbc:postgresql://db.example.com/app", "u", "p", ORIGIN))
                .singleElement().asString().contains("DB_SSL_MODE is not set");
    }

    @Test
    void lastSslModeWinsLikeTheDriver() {
        assertThat(check("jdbc:postgresql://db.example.com/app?sslmode=verify-full&sslmode=disable", "u", "p", ORIGIN))
                .isNotEmpty();
    }

    @Test
    void refusesMissingCredentialsAndNames() {
        List<String> problems = check("jdbc:postgresql://:5432/?sslmode=verify-full", " ", null, ORIGIN);
        assertThat(problems).anyMatch(p -> p.contains("POSTGRES_USER"))
                .anyMatch(p -> p.contains("POSTGRES_PASSWORD"))
                .anyMatch(p -> p.contains("DB_HOST"))
                .anyMatch(p -> p.contains("POSTGRES_DB"));
    }

    @Test
    void refusesANonPostgresUrl() {
        assertThat(check("jdbc:mysql://x/y", "u", "p", ORIGIN)).hasSize(1);
        assertThat(check(null, "u", "p", ORIGIN)).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", " ", " , ", "*", "https://*.example.com", "http://app.example.com", "https://localhost",
            "https://app.localhost", "http://localhost:8081", "https://app.example.com/", "https://app.example.com/path",
            "https://app", "app.example.com", "https://user@app.example.com", "https://app.example.com:99999x"})
    void refusesCorsThatIsNotAnExactHttpsOrigin(String cors) {
        assertThat(check(OK_URL, "u", "p", cors)).isNotEmpty();
    }

    @Test
    void messagesNeverRepeatValues() {
        List<String> problems = check("jdbc:postgresql://secret-host.example.com/secretdb?sslmode=require", "secretuser",
                " ", "http://secret-origin.example.com");
        assertThat(String.join(" ", problems)).doesNotContain("secret");
    }
}
