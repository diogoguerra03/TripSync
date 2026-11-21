package com.tripsync.auth;

import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Supabase JWT validation settings. {@code supabaseUrl} comes from the SUPABASE_URL env var.
 *
 * <p>{@code allowInsecureHttp} (tripsync.auth.allow-insecure-http, default false) permits an
 * http:// Supabase URL, e.g. a local Supabase stack. It must never be enabled in application.yml
 * or application-prod.yml; set it only in local/test overrides. Over plain http the JWKS could be
 * tampered with in transit, which would let an attacker forge tokens.
 */
@ConfigurationProperties("tripsync.auth")
public record AuthProperties(String supabaseUrl, String audience, Duration clockSkew, boolean allowInsecureHttp) {

    public AuthProperties {
        supabaseUrl = supabaseUrl == null ? "" : lowercaseScheme(supabaseUrl.strip().replaceAll("/+$", ""));
        audience = (audience == null || audience.isBlank()) ? "authenticated" : audience;
        clockSkew = clockSkew == null ? Duration.ofSeconds(60) : clockSkew;
    }

    /** Lowercases only the scheme (RFC 3986: case-insensitive); host and path are left untouched. */
    private static String lowercaseScheme(String url) {
        int i = url.indexOf("://");
        return i > 0 ? url.substring(0, i).toLowerCase(java.util.Locale.ROOT) + url.substring(i) : url;
    }

    public String issuer() {
        return supabaseUrl + "/auth/v1";
    }

    public String jwkSetUri() {
        return issuer() + "/.well-known/jwks.json";
    }

    /** Fails fast with messages that never echo the configured value. */
    void validate() {
        if (supabaseUrl.isBlank()) {
            throw new IllegalStateException(
                    "SUPABASE_URL is not set (tripsync.auth.supabase-url); cannot validate JWTs");
        }
        URI uri;
        try {
            uri = URI.create(supabaseUrl);
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("SUPABASE_URL is not a valid URL");
        }
        boolean https = "https".equalsIgnoreCase(uri.getScheme());
        boolean http = "http".equalsIgnoreCase(uri.getScheme());
        if (!https && !http) {
            throw new IllegalStateException("SUPABASE_URL must start with https://");
        }
        if (uri.getHost() == null || uri.getHost().isBlank()) {
            throw new IllegalStateException("SUPABASE_URL must include a host");
        }
        // java.net.URI drops empty markers ('?', '#'), so the raw string is checked as well.
        if (uri.getRawUserInfo() != null || supabaseUrl.indexOf('@') >= 0) {
            throw new IllegalStateException("SUPABASE_URL must not contain credentials (user@)");
        }
        if (uri.getRawQuery() != null || supabaseUrl.indexOf('?') >= 0) {
            throw new IllegalStateException("SUPABASE_URL must not contain a query string");
        }
        if (uri.getRawFragment() != null || supabaseUrl.indexOf('#') >= 0) {
            throw new IllegalStateException("SUPABASE_URL must not contain a fragment");
        }
        if (http && !allowInsecureHttp) {
            throw new IllegalStateException(
                    "SUPABASE_URL must use https:// (http:// needs tripsync.auth.allow-insecure-http=true)");
        }
    }
}
