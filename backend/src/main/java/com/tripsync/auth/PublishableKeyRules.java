package com.tripsync.auth;

import java.util.Base64;
import java.util.Locale;
import java.util.regex.Pattern;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Startup validation of SUPABASE_PUBLISHABLE_KEY. Messages never contain the key (or any part of it).
 *
 * <p>Accepted: ONLY the new publishable key format {@code sb_publishable_} + 16..128 characters of
 * {@code [A-Za-z0-9_-]} (Supabase API keys docs, read 2026-11-23: publishable keys are short opaque
 * strings, not JWTs; real ones are about 31 characters after the prefix). Legacy anon JWT keys are NOT
 * accepted: the project's frontend config documents the publishable key
 * (frontend/.env.example: {@code EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable...}; the variable keeps the old
 * "ANON" name but holds a publishable key) and Supabase announces the legacy keys are deprecated by the end of
 * 2026. Accepting JWT-shaped keys would only widen what could be configured by mistake.
 *
 * <p>Always rejected, with a specific message so the operator can fix it:
 * <ul>
 *   <li>{@code sb_secret_*} (case-insensitive) and JWTs whose payload role is service_role
 *       (case-insensitive, padded or unpadded base64url);</li>
 *   <li>JWTs that look like a USER access token (role authenticated, or a sub/session_id claim);</li>
 *   <li>any other JWT-shaped value (legacy anon key: not supported, see above);</li>
 *   <li>obvious placeholders: contains {@code <} or {@code >}, or (case-insensitive) {@code your},
 *       {@code changeme}, {@code placeholder}, {@code example}, {@code xxxx}, or the part after the prefix
 *       is one repeated character. The list is deliberately short; {@code xxxx} (not {@code xxx}) keeps the
 *       chance of rejecting a genuine random 31 character key around 0.003%.</li>
 * </ul>
 */
final class PublishableKeyRules {

    static final String PREFIX = "sb_publishable_";
    static final int MAX_KEY_LENGTH = 1024;

    private static final Pattern BODY = Pattern.compile("[A-Za-z0-9_-]{16,128}");
    private static final String[] PLACEHOLDER_WORDS = {"your", "changeme", "placeholder", "example", "xxxx"};
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private PublishableKeyRules() {
    }

    /** @throws IllegalStateException with a generic message when the key must not be used. */
    static void validate(String key) {
        if (key.length() > MAX_KEY_LENGTH || !key.chars().allMatch(c -> c > 0x20 && c < 0x7f)) {
            throw new IllegalStateException("SUPABASE_PUBLISHABLE_KEY has an invalid format");
        }
        if (key.toLowerCase(Locale.ROOT).startsWith("sb_secret_")) {
            throw new IllegalStateException(
                    "SUPABASE_PUBLISHABLE_KEY must be the publishable key, never a secret/service_role key");
        }
        String[] parts = key.split("\\.", -1);
        if (parts.length == 3 || key.startsWith("eyJ")) {
            throw jwtProblem(parts.length == 3 ? parts[1] : "");
        }
        if (!key.startsWith(PREFIX)) {
            throw new IllegalStateException("SUPABASE_PUBLISHABLE_KEY must start with " + PREFIX
                    + " (legacy JWT anon keys are not supported)");
        }
        String body = key.substring(PREFIX.length());
        if (isPlaceholder(body)) {
            throw new IllegalStateException("SUPABASE_PUBLISHABLE_KEY looks like a placeholder, set the real "
                    + "publishable key");
        }
        if (!BODY.matcher(body).matches()) {
            throw new IllegalStateException("SUPABASE_PUBLISHABLE_KEY has an invalid format (expected "
                    + PREFIX + " followed by 16-128 letters, digits, '_' or '-')");
        }
    }

    private static boolean isPlaceholder(String body) {
        String lower = body.toLowerCase(Locale.ROOT);
        if (lower.indexOf('<') >= 0 || lower.indexOf('>') >= 0 || (!lower.isEmpty() && lower.chars().distinct().count() == 1)) {
            return true;
        }
        for (String word : PLACEHOLDER_WORDS) {
            if (lower.contains(word)) {
                return true;
            }
        }
        return false;
    }

    /** Classifies a JWT-shaped key by its (unverified) payload. */
    private static IllegalStateException jwtProblem(String payloadPart) {
        JsonNode payload = decode(payloadPart);
        String role = payload == null ? null : payload.path("role").asString(null);
        if (role != null && role.strip().equalsIgnoreCase("service_role")) {
            return new IllegalStateException(
                    "SUPABASE_PUBLISHABLE_KEY must be the publishable key, never a secret/service_role key");
        }
        if (payload != null && ((role != null && role.strip().equalsIgnoreCase("authenticated"))
                || payload.has("sub") || payload.has("session_id"))) {
            return new IllegalStateException(
                    "SUPABASE_PUBLISHABLE_KEY looks like a user access token, not an API key");
        }
        return new IllegalStateException("SUPABASE_PUBLISHABLE_KEY must be a " + PREFIX
                + " key; legacy JWT keys (anon/service_role) are not supported");
    }

    /** Decodes (never verifies) a base64url payload, padded or not; null when it is not a JSON object. */
    private static JsonNode decode(String part) {
        try {
            String unpadded = part.endsWith("=") ? part.replaceFirst("=+$", "") : part;
            JsonNode node = JSON.readTree(Base64.getUrlDecoder().decode(unpadded));
            return node != null && node.isObject() ? node : null;
        } catch (RuntimeException e) {
            return null;
        }
    }
}
