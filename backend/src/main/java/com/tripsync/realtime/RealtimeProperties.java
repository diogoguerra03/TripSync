package com.tripsync.realtime;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Limits of the trip event streams. All of them are PER INSTANCE: events are delivered in memory, so only one instance
 * is supported.
 *
 * @param maxConnections open streams of the instance
 * @param maxConnectionsPerUser open streams of one account
 * @param heartbeat how often a comment is written to an idle stream
 * @param maxLifetime a stream is closed after this, or at the token's exp if that comes first
 * @param retryAfter what a refused client is told to wait
 * @param shutdownWait how long shutdown waits for streams to be told and closed
 */
@ConfigurationProperties("tripsync.realtime")
public record RealtimeProperties(
        @DefaultValue("200") int maxConnections,
        @DefaultValue("5") int maxConnectionsPerUser,
        @DefaultValue("20s") Duration heartbeat,
        @DefaultValue("30m") Duration maxLifetime,
        @DefaultValue("30s") Duration retryAfter,
        @DefaultValue("5s") Duration shutdownWait) {

    public RealtimeProperties {
        require(maxConnections >= 1 && maxConnections <= 1000, "max-connections must be 1..1000");
        require(maxConnectionsPerUser >= 1 && maxConnectionsPerUser <= maxConnections,
                "max-connections-per-user must be 1..max-connections");
        require(within(heartbeat, 50, 60_000), "heartbeat must be 50ms..60s");
        require(within(maxLifetime, 100, 3_600_000), "max-lifetime must be 100ms..1h");
        require(within(retryAfter, 1_000, 3_600_000), "retry-after must be 1s..1h");
        require(within(shutdownWait, 0, 20_000), "shutdown-wait must be 0..20s");
    }

    private static boolean within(Duration value, long minMillis, long maxMillis) {
        return value != null && value.toMillis() >= minMillis && value.toMillis() <= maxMillis;
    }

    private static void require(boolean ok, String message) {
        if (!ok) {
            throw new IllegalArgumentException("tripsync.realtime." + message);
        }
    }
}
