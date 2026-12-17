package com.tripsync.config;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.beans.factory.config.BeanFactoryPostProcessor;
import org.springframework.beans.factory.config.ConfigurableListableBeanFactory;
import org.springframework.context.EnvironmentAware;
import org.springframework.core.env.Environment;

/**
 * Refuses to start the {@code prod} profile with a configuration that is unsafe or incomplete. It runs as a
 * {@link BeanFactoryPostProcessor}, i.e. before the data source, Flyway or the web server exist, so a bad value never
 * reaches a database or a client. Messages name the setting and never repeat its value.
 *
 * <p>Rules: the database needs a host, name, user and password and TLS that is either verified ({@code verify-full}) or
 * explicitly off for an internal, single-label host such as the Compose service {@code db} (or loopback); CORS needs an
 * explicit list of exact https origins (no wildcard, path, localhost or plain http).
 */
public final class ProductionConfigGuard implements BeanFactoryPostProcessor, EnvironmentAware {

    private static final Pattern ORIGIN = Pattern.compile("^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?$");
    private static final java.util.Set<String> PROVIDER_ADMIN = java.util.Set.of("avnadmin");
    private static final Pattern IPV4 = Pattern.compile("^[0-9]{1,3}(\\.[0-9]{1,3}){3}$");

    private Environment environment;

    @Override
    public void setEnvironment(Environment environment) {
        this.environment = environment;
    }

    @Override
    public void postProcessBeanFactory(ConfigurableListableBeanFactory beanFactory) {
        List<String> problems = check(
                environment.getProperty("spring.datasource.url"),
                environment.getProperty("spring.datasource.username"),
                environment.getProperty("spring.datasource.password"),
                environment.getProperty("tripsync.cors.allowed-origins"),
                environment.getProperty("tripsync.auth.supabase-url"),
                environment.getProperty("tripsync.auth.email-verification.publishable-key"),
                environment.getProperty("spring.flyway.url"),
                environment.getProperty("spring.flyway.user"),
                environment.getProperty("spring.flyway.password"));
        if (!problems.isEmpty()) {
            throw new IllegalStateException("Unsafe or incomplete production configuration: " + String.join("; ", problems));
        }
    }

    /** All problems found, in a stable order. Pure, for testing. */
    public static List<String> check(String jdbcUrl, String user, String password, String corsOrigins,
            String supabaseUrl, String publishableKey) {
        return check(jdbcUrl, user, password, corsOrigins, supabaseUrl, publishableKey, null, null, null);
    }

    /** As above, also checking the migration connection (Flyway), whose URL, user and password may differ. */
    public static List<String> check(String jdbcUrl, String user, String password, String corsOrigins,
            String supabaseUrl, String publishableKey, String flywayUrl, String flywayUser, String flywayPassword) {
        List<String> problems = new ArrayList<>();
        database(jdbcUrl, user, password, problems);
        if (flywayUrl != null || flywayUser != null || flywayPassword != null) {
            List<String> migration = new ArrayList<>();
            database(flywayUrl, flywayUser, flywayPassword, migration);
            for (String problem : migration) {
                if (!problems.contains(problem)) {
                    problems.add("migration connection: " + problem);
                }
            }
        }
        cors(corsOrigins, problems);
        supabase(supabaseUrl, publishableKey, problems);
        return problems;
    }

    /** Early and cheap; the full rules stay where they are (AuthProperties, PublishableKeyRules) and run later. */
    private static void supabase(String url, String publishableKey, List<String> problems) {
        if (url == null || url.isBlank()) {
            problems.add("SUPABASE_URL is not set");
        } else if (!url.strip().toLowerCase(Locale.ROOT).startsWith("https://")) {
            problems.add("SUPABASE_URL must start with https://");
        }
        if (publishableKey == null || publishableKey.isBlank()) {
            problems.add("SUPABASE_PUBLISHABLE_KEY is not set");
        } else if (!publishableKey.strip().startsWith("sb_publishable_")) {
            problems.add("SUPABASE_PUBLISHABLE_KEY must be a publishable key (sb_publishable_...)");
        }
    }

    private static void database(String jdbcUrl, String user, String password, List<String> problems) {
        if (user == null || user.isBlank()) {
            problems.add("POSTGRES_USER is not set");
        }
        else if (PROVIDER_ADMIN.contains(user.strip().toLowerCase(Locale.ROOT))) {
            problems.add("the provider administrator account must not be used by the application or by migrations;"
                    + " create dedicated least-privilege roles (deploy/postgres/)");
        }
        if (password == null || password.isBlank()) {
            problems.add("POSTGRES_PASSWORD is not set");
        }
        if (jdbcUrl == null || !jdbcUrl.startsWith("jdbc:postgresql://")) {
            problems.add("the database URL (DB_HOST, DB_PORT, POSTGRES_DB) is not a jdbc:postgresql:// URL");
            return;
        }
        URI uri;
        try {
            uri = URI.create(jdbcUrl.substring("jdbc:".length()));
        } catch (IllegalArgumentException e) {
            problems.add("the database URL is not valid (check DB_HOST, DB_PORT, POSTGRES_DB, DB_JDBC_OPTIONS)");
            return;
        }
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
        String path = uri.getPath() == null ? "" : uri.getPath();
        if (host.isBlank()) {
            problems.add("DB_HOST is not set");
        }
        if (path.length() <= 1) {
            problems.add("POSTGRES_DB is not set");
        }
        String sslmode = queryParameter(uri.getRawQuery(), "sslmode");
        if (sslmode == null) {
            problems.add("DB_SSL_MODE is not set");
        } else if (sslmode.equals("verify-full")) {
            // verified TLS: certificate chain and host name
        } else if (sslmode.equals("disable")) {
            if (!internalHost(host)) {
                problems.add("DB_SSL_MODE=disable is only allowed for a loopback or single-label internal host such as"
                        + " the Compose service \"db\"; use verify-full for any other host");
            }
        } else {
            problems.add("DB_SSL_MODE must be verify-full (or disable for an internal host); require, verify-ca,"
                    + " prefer and allow do not verify the server");
        }
        for (String key : new String[] {"sslfactory", "sslfactoryarg", "sslhostnameverifier"}) {
            if (queryParameter(uri.getRawQuery(), key) != null) {
                problems.add("DB_JDBC_OPTIONS must not set " + key + ": a custom TLS factory or host name verifier can"
                        + " turn verify-full into an unverified connection");
            }
        }
    }

    static boolean internalHost(String host) {
        if (host.equals("localhost") || host.equals("::1") || host.equals("[::1]")) {
            return true;
        }
        if (IPV4.matcher(host).matches()) {
            return host.startsWith("127.");
        }
        return !host.isEmpty() && host.indexOf('.') < 0 && host.indexOf(':') < 0;
    }

    private static String queryParameter(String rawQuery, String name) {
        if (rawQuery == null) {
            return null;
        }
        String found = null;
        for (String pair : rawQuery.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0 && pair.substring(0, eq).equalsIgnoreCase(name)) {
                found = pair.substring(eq + 1).toLowerCase(Locale.ROOT); // the last one wins, as in the driver
            }
        }
        return found;
    }

    private static void cors(String raw, List<String> problems) {
        List<String> origins = new ArrayList<>();
        if (raw != null) {
            for (String o : raw.split(",")) {
                if (!o.isBlank()) {
                    origins.add(o.strip());
                }
            }
        }
        if (origins.isEmpty()) {
            problems.add("CORS_ALLOWED_ORIGINS is not set (exact https origins, comma-separated)");
            return;
        }
        for (String o : origins) {
            String lower = o.toLowerCase(Locale.ROOT);
            if (!ORIGIN.matcher(lower).matches() || lower.endsWith(".localhost") || lower.contains("*")) {
                problems.add("CORS_ALLOWED_ORIGINS contains an entry that is not an exact https origin without path,"
                        + " wildcard or localhost");
                return;
            }
        }
    }
}
