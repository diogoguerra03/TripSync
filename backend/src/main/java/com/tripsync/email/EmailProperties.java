package com.tripsync.email;

import java.net.URI;
import java.time.Duration;
import java.util.regex.Pattern;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of application emails (phase 13). OFF unless {@code enabled} is true; when enabled the configuration is
 * validated at startup and an incomplete one stops the application (a half-configured mailer must not silently
 * drop invitations). {@code apiKey} is a backend-only secret: it is sent only in the provider's {@code api-key}
 * header and never logged, returned or part of an error. The provider's address is fixed in code.
 *
 * <p>The daily limit counts only what this application sends. Supabase authentication emails use the same provider
 * account independently, so it is NOT a cap on the account.
 */
@ConfigurationProperties("tripsync.email")
public record EmailProperties(
        Boolean enabled, String apiKey, String senderEmail, String senderName, String publicWebUrl,
        Integer dailyLimit, Duration connectTimeout, Duration requestTimeout, Integer maxResponseBytes,
        Duration pollInterval, Integer batchSize, Integer maxAttempts, Duration claimLease,
        Integer perRecipientPerDay, Integer perInviterPerDay) {

    private static final Pattern ADDRESS = Pattern.compile("^[A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9.-]{1,253}\\.[A-Za-z]{2,24}$");
    private static final Pattern NAME = Pattern.compile("^[\\p{L}\\p{N} ._'-]{1,70}$");

    public EmailProperties {
        enabled = enabled != null && enabled;
        apiKey = apiKey == null ? "" : apiKey.strip();
        senderEmail = senderEmail == null ? "" : senderEmail.strip();
        senderName = senderName == null || senderName.isBlank() ? "TripSync" : senderName.strip();
        publicWebUrl = publicWebUrl == null ? "" : publicWebUrl.strip();
        dailyLimit = dailyLimit == null ? 50 : dailyLimit;
        connectTimeout = connectTimeout == null ? Duration.ofSeconds(3) : connectTimeout;
        requestTimeout = requestTimeout == null ? Duration.ofSeconds(8) : requestTimeout;
        maxResponseBytes = maxResponseBytes == null ? 16384 : maxResponseBytes;
        pollInterval = pollInterval == null ? Duration.ofSeconds(15) : pollInterval;
        batchSize = batchSize == null ? 5 : batchSize;
        maxAttempts = maxAttempts == null ? 4 : maxAttempts;
        claimLease = claimLease == null ? Duration.ofMinutes(2) : claimLease;
        perRecipientPerDay = perRecipientPerDay == null ? 3 : perRecipientPerDay;
        perInviterPerDay = perInviterPerDay == null ? 20 : perInviterPerDay;
    }

    /** The web address the email's button points to: validated, no trailing slash. */
    public URI webBase() {
        return URI.create(publicWebUrl.endsWith("/") ? publicWebUrl.substring(0, publicWebUrl.length() - 1) : publicWebUrl);
    }

    /** Startup validation. Nothing is checked while the feature is off. Messages name settings, never values. */
    public void validate() {
        if (!enabled) {
            return;
        }
        require(!apiKey.isEmpty() && !apiKey.contains("replace_me") && apiKey.length() <= 300
                && apiKey.chars().allMatch(c -> c > 32 && c < 127), "BREVO_API_KEY must be set");
        require(ADDRESS.matcher(senderEmail).matches(), "BREVO_SENDER_EMAIL must be a plain email address");
        require(NAME.matcher(senderName).matches(), "BREVO_SENDER_NAME must be 1-70 letters, digits or . ' - _");
        requireWebUrl();
        timeout(connectTimeout, "connect-timeout");
        timeout(requestTimeout, "request-timeout");
        range(dailyLimit, 1, 300, "daily-limit");
        range(maxResponseBytes, 1024, 262144, "max-response-bytes");
        require(pollInterval.compareTo(Duration.ofSeconds(1)) >= 0 && pollInterval.compareTo(Duration.ofMinutes(10)) <= 0,
                "tripsync.email.poll-interval must be between 1s and 10m");
        range(batchSize, 1, 20, "batch-size");
        range(maxAttempts, 1, 10, "max-attempts");
        require(claimLease.compareTo(requestTimeout.plusSeconds(30)) >= 0 && claimLease.compareTo(Duration.ofHours(1)) <= 0,
                "tripsync.email.claim-lease must be at least request-timeout + 30s and at most 1h");
        range(perRecipientPerDay, 1, 50, "per-recipient-per-day");
        range(perInviterPerDay, 1, 500, "per-inviter-per-day");
    }

    private void requireWebUrl() {
        try {
            URI uri = URI.create(publicWebUrl);
            boolean local = "localhost".equals(uri.getHost()) || "127.0.0.1".equals(uri.getHost());
            require(uri.getHost() != null && uri.getUserInfo() == null && uri.getRawQuery() == null
                    && uri.getRawFragment() == null && (uri.getRawPath() == null || uri.getRawPath().isEmpty()
                    || uri.getRawPath().equals("/"))
                    && ("https".equals(uri.getScheme()) || (local && "http".equals(uri.getScheme()))),
                    "TRIPSYNC_PUBLIC_WEB_URL must be an https origin (no path, query or credentials)");
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("TRIPSYNC_PUBLIC_WEB_URL must be an https origin (no path, query or credentials)");
        }
    }

    private static void timeout(Duration value, String name) {
        require(value.compareTo(Duration.ofMillis(100)) >= 0 && value.compareTo(Duration.ofSeconds(30)) <= 0,
                "tripsync.email." + name + " must be between 100ms and 30s");
    }

    private static void range(int value, int min, int max, String name) {
        require(value >= min && value <= max, "tripsync.email." + name + " must be between " + min + " and " + max);
    }

    private static void require(boolean ok, String message) {
        if (!ok) {
            throw new IllegalStateException("Email configuration: " + message);
        }
    }

    /** Never print the key. */
    @Override
    public String toString() {
        return "EmailProperties[enabled=" + enabled + ", apiKey=" + (apiKey.isEmpty() ? "<unset>" : "***")
                + ", dailyLimit=" + dailyLimit + "]";
    }
}
