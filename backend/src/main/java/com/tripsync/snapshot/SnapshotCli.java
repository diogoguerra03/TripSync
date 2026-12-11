package com.tripsync.snapshot;

import com.tripsync.itinerary.Place;
import java.io.PrintStream;
import java.nio.file.Path;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * The snapshot command (an explicit, manual tool: no endpoint, no scheduler, no background job; a user request never starts
 * it). Run it from the packaged application:
 *
 * <pre>
 * java -Dloader.main=com.tripsync.snapshot.SnapshotCli -cp backend.jar org.springframework.boot.loader.launch.PropertiesLauncher \
 *     refresh --city Lisbon --country PT --lat 38.7077507 --lon -9.1365919 --languages pt,en [--dry-run] [--force]
 * </pre>
 *
 * Commands: {@code refresh} (fetch, validate, activate), {@code refresh --dry-run} (fetch and validate, write nothing to
 * the database), {@code print-query} (the exact request, no network, no database), {@code status} (what is stored).
 * Other options: {@code --radius-m} (default 8000), {@code --force} (refresh even when fresh), {@code --save-raw DIR}
 * (keep the public answer for review), {@code --fresh-days} (default 30), {@code --replace-location} (replace the active
 * snapshot of this city and country name although it is of a centre far away: without it, that is refused, because two
 * cities of one country can share a name and only one of them can have a snapshot).
 *
 * <p>Environment: {@code WIKIDATA_USER_AGENT} (required for a request: {@code Name/version (contact)}; never printed, and
 * never part of the repository), and the application's {@code DB_HOST}, {@code DB_PORT}, {@code POSTGRES_DB},
 * {@code POSTGRES_USER}, {@code POSTGRES_PASSWORD} (never printed). The output is outcome lines with numbers and bare
 * categories only: no credential, no User-Agent, no answer text.
 */
public final class SnapshotCli {

    private SnapshotCli() {
    }

    public static void main(String[] args) {
        System.exit(run(args, System.getenv(), System.out, System.err, new WikidataTransport.Http(), Clock.systemUTC(), null));
    }

    /** The whole command with its seams exposed for tests. {@code storage} null opens the database from the environment. */
    static int run(String[] args, Map<String, String> env, PrintStream out, PrintStream err, WikidataTransport transport,
            Clock clock, SnapshotStore storage) {
        if (args.length == 0 || args[0].equals("--help") || args[0].equals("help")) {
            out.println("Usage: refresh|print-query|status --city NAME --country CC --lat N --lon N [--languages en,pt] "
                    + "[--radius-m 8000] [--dry-run] [--force] [--replace-location] [--save-raw DIR] [--fresh-days 30]");
            return args.length == 0 ? 2 : 0;
        }
        String command = args[0];
        Map<String, String> options = new java.util.HashMap<>();
        for (int i = 1; i < args.length; i++) {
            if (!args[i].startsWith("--")) {
                err.println("error: unexpected argument");
                return 2;
            }
            String name = args[i].substring(2);
            boolean flag = name.equals("dry-run") || name.equals("force")
                    || name.equals("replace-location");
            if (flag) {
                options.put(name, "true");
            } else if (i + 1 < args.length) {
                options.put(name, args[++i]);
            } else {
                err.println("error: missing value");
                return 2;
            }
        }
        try {
            String city = required(options, "city");
            String country = required(options, "country").toLowerCase(java.util.Locale.ROOT);
            double latitude = number(required(options, "lat"), Place.MAX_LATITUDE);
            double longitude = number(required(options, "lon"), Place.MAX_LONGITUDE);
            int radius = options.containsKey("radius-m") ? (int) number(options.get("radius-m"), 50_000)
                    : SnapshotRefresh.DEFAULT_RADIUS_METERS;
            if (radius < 1) {
                throw new IllegalArgumentException("radius-m");
            }
            List<String> languages = new ArrayList<>(List.of(options.getOrDefault("languages", "en").split(",")));
            if (!languages.contains("en")) {
                languages.add("en"); // the fallback of the chain is always asked for
            }
            if (languages.size() > WikidataClassPolicy.MAX_LANGUAGES || !languages.stream().allMatch(
                    WikidataClassPolicy::validLanguage)) {
                throw new IllegalArgumentException("languages");
            }
            SnapshotProperties properties = options.containsKey("fresh-days") ? new SnapshotProperties(
                    java.time.Duration.ofDays((long) number(options.get("fresh-days"), 3650)), null, null)
                    : SnapshotProperties.defaults();
            if (command.equals("print-query")) {
                out.println(WikidataClassPolicy.query(latitude, longitude, radius, languages, SnapshotRefresh.QUERY_LIMIT));
                return 0;
            }
            if (!command.equals("refresh") && !command.equals("status")) {
                err.println("error: unknown command");
                return 2;
            }
            SnapshotStore repository = storage != null ? storage : open(env);
            String key = com.tripsync.planning.DestinationRules.key(city, country).orElseThrow(
                    () -> new IllegalArgumentException("city"));
            if (command.equals("status")) {
                status(out, "active", repository.active(key));
                status(out, "previous", repository.previous(key));
                return 0;
            }
            String agent = env.get("WIKIDATA_USER_AGENT");
            if (agent == null || !WikidataTransport.USER_AGENT.matcher(agent).matches()) {
                err.println("error: set WIKIDATA_USER_AGENT to \"Name/version (contact)\" (it is never printed or committed)");
                return 2;
            }
            SnapshotRefresh refresh = new SnapshotRefresh(transport, repository, properties, clock, agent);
            SnapshotRefresh.Outcome outcome = refresh.run(new SnapshotRefresh.Request(city, country, latitude, longitude,
                    radius, languages, options.containsKey("dry-run"), options.containsKey("force"),
                    options.containsKey("save-raw") ? Path.of(options.get("save-raw")) : null,
                    options.containsKey("replace-location")));
            out.println("outcome=" + outcome.status() + (outcome.category() == null ? "" : " reason=" + outcome.category())
                    + " rows=" + outcome.rows() + " places=" + outcome.places() + " rejected=" + outcome.rejected()
                    + " limitReached=" + outcome.limitReached());
            return outcome.status() == SnapshotRefresh.Status.FAILED ? 1 : 0;
        } catch (IllegalArgumentException e) {
            err.println("error: invalid or missing option");
            return 2;
        } catch (RuntimeException e) {
            err.println("error: " + e.getClass().getSimpleName()); // class only: a message could carry a connection string
            return 1;
        }
    }

    private static void status(PrintStream out, String label, java.util.Optional<SnapshotMeta> meta) {
        out.println(label + "=" + meta.map(m -> "places=" + m.placeCount() + " fetchedAt=" + m.fetchedAt() + " policy="
                + m.classPolicyVersion() + " query=" + m.queryVersion()).orElse("none"));
    }

    private static String required(Map<String, String> options, String name) {
        String value = options.get(name);
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(name);
        }
        return value;
    }

    private static double number(String text, double limit) {
        double value = Double.parseDouble(text); // NumberFormatException is an IllegalArgumentException
        if (!Place.isWithin(value, limit)) {
            throw new IllegalArgumentException("range");
        }
        return value;
    }

    private static SnapshotStore open(Map<String, String> env) {
        String url = "jdbc:postgresql://" + env.getOrDefault("DB_HOST", "localhost") + ":" + env.getOrDefault("DB_PORT", "5432")
                + "/" + env.getOrDefault("POSTGRES_DB", "tripsync");
        DriverManagerDataSource source = new DriverManagerDataSource(url, env.getOrDefault("POSTGRES_USER", "tripsync"),
                env.getOrDefault("POSTGRES_PASSWORD", ""));
        DataSource dataSource = source;
        return new JdbcSnapshotStore(dataSource);
    }
}
