package com.tripsync.ai;

import static com.tripsync.ai.AiProviderException.Category.BILLING;
import static com.tripsync.ai.AiProviderException.Category.INVALID_OUTPUT;
import static com.tripsync.ai.AiProviderException.Category.KEY_REJECTED;
import static com.tripsync.ai.AiProviderException.Category.MALFORMED;
import static com.tripsync.ai.AiProviderException.Category.MODEL_UNAVAILABLE;
import static com.tripsync.ai.AiProviderException.Category.NO_OUTPUT;
import static com.tripsync.ai.AiProviderException.Category.QUOTA_EXHAUSTED;
import static com.tripsync.ai.AiProviderException.Category.RATE_LIMITED;
import static com.tripsync.ai.AiProviderException.Category.REDIRECT;
import static com.tripsync.ai.AiProviderException.Category.REFUSED;
import static com.tripsync.ai.AiProviderException.Category.REQUEST_REJECTED;
import static com.tripsync.ai.AiProviderException.Category.SERVER_ERROR;
import static com.tripsync.ai.AiProviderException.Category.TIMEOUT;
import static com.tripsync.ai.AiProviderException.Category.TRUNCATED;
import static com.tripsync.ai.AiProviderException.Category.UNEXPECTED_STATUS;

import java.util.Set;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads what the Interactions API answers (documented shape, read 2026-12-05). Only {@code status}, the text of
 * {@code model_output} steps, {@code usage} and error codes are looked at; the provider's messages are never read.
 */
final class GeminiResponses {

    /** Error codes by which generation says it was blocked. */
    private static final Set<String> BLOCKED = Set.of(
            "safety", "recitation", "language", "prohibited_content", "spii", "blocklist", "content_blocked");
    private static final long MAX_TOKENS = 100_000_000;
    private static final long MAX_RETRY_AFTER = 86_400;
    private static final Pattern SECONDS = Pattern.compile("[0-9]{1,9}");

    private static final JsonMapper JSON = JsonMapper.builder()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .build();

    private GeminiResponses() {
    }

    /** A status other than 200. {@code body} is null when it is not worth reading. */
    static AiProviderException failure(int status, byte[] body, String retryAfter) {
        JsonNode root = body == null ? null : read(body);
        Long wait = retryAfter != null && SECONDS.matcher(retryAfter.strip()).matches()
                ? Math.max(1, Math.min(MAX_RETRY_AFTER, Long.parseLong(retryAfter.strip())))
                : null;
        if (blocked(root)) {
            return new AiProviderException(REFUSED);
        }
        AiProviderException.Category category = switch (status) {
            case 401, 403 -> KEY_REJECTED;
            case 402 -> BILLING;
            case 404 -> MODEL_UNAVAILABLE;
            case 429 -> hasCode(root, "quota_exceeded") ? QUOTA_EXHAUSTED : RATE_LIMITED;
            case 504 -> TIMEOUT;
            case 400, 413, 415, 422 -> REQUEST_REJECTED;
            default -> status >= 500 ? SERVER_ERROR
                    : status >= 300 && status < 400 ? REDIRECT : UNEXPECTED_STATUS;
        };
        return new AiProviderException(category, null, wait);
    }

    /** The safe facts of an answer; {@code body} is null when it is not worth reading. */
    static AiDiagnostics diagnostics(int status, byte[] body, String headerRequestId) {
        JsonNode root = body == null ? null : read(body);
        boolean object = root != null && root.isObject();
        String code = object && root.get("error") != null ? string(root.get("error").get("code")) : null;
        if (code == null && object && root.get("errors") != null && root.get("errors").isArray()
                && !root.get("errors").isEmpty()) {
            code = string(root.get("errors").get(0).get("code"));
        }
        String requestId = headerRequestId != null || !object ? headerRequestId : string(root.get("id"));
        return new AiDiagnostics(status, object ? string(root.get("status")) : null, code, requestId);
    }

    /** A 200 answer: the output, when the interaction completed and its text has the requested shape. */
    static AiResult result(byte[] body, AiSchema.Obj schema) {
        JsonNode root = read(body);
        if (root == null || !root.isObject()) {
            throw new AiProviderException(MALFORMED);
        }
        AiUsage usage = usage(root.get("usage"));
        if (blocked(root)) {
            throw new AiProviderException(REFUSED, usage, null);
        }
        String status = string(root.get("status"));
        if (!"completed".equals(status)) {
            AiProviderException.Category category =
                    "incomplete".equals(status) || "requires_continuation".equals(status) ? TRUNCATED
                    : "failed".equals(status) || "cancelled".equals(status) ? SERVER_ERROR : MALFORMED;
            throw new AiProviderException(category, usage, null);
        }
        String text = text(root.get("steps"), usage);
        if (text.isBlank()) {
            throw new AiProviderException(NO_OUTPUT, usage, null);
        }
        JsonNode output;
        try {
            output = JSON.readTree(text);
        } catch (JacksonException e) {
            throw new AiProviderException(INVALID_OUTPUT, usage, null);
        }
        if (!schema.matches(output)) {
            throw new AiProviderException(INVALID_OUTPUT, usage, null);
        }
        return new AiResult(output, usage);
    }

    private static String text(JsonNode steps, AiUsage usage) {
        if (steps == null || !steps.isArray()) {
            throw new AiProviderException(MALFORMED, usage, null);
        }
        StringBuilder text = new StringBuilder();
        for (JsonNode step : steps) {
            if (!"model_output".equals(string(step.get("type")))) {
                continue; // thoughts and the echo of the input
            }
            JsonNode content = step.get("content");
            if (content == null || !content.isArray()) {
                throw new AiProviderException(MALFORMED, usage, null);
            }
            for (JsonNode part : content) {
                String piece = "text".equals(string(part.get("type"))) ? string(part.get("text")) : null;
                if (piece == null) {
                    throw new AiProviderException(MALFORMED, usage, null);
                }
                text.append(piece);
            }
        }
        return text.toString();
    }

    private static JsonNode read(byte[] body) {
        try {
            return JSON.readTree(body);
        } catch (JacksonException e) {
            return null;
        }
    }

    private static boolean blocked(JsonNode root) {
        return BLOCKED.stream().anyMatch(code -> hasCode(root, code));
    }

    /** Whether {@code error.code} or one of {@code errors[].code} is this one. */
    private static boolean hasCode(JsonNode root, String code) {
        if (root == null || !root.isObject()) {
            return false;
        }
        JsonNode one = root.get("error");
        if (one != null && code.equals(string(one.get("code")))) {
            return true;
        }
        JsonNode many = root.get("errors");
        if (many != null && many.isArray()) {
            for (JsonNode error : many) {
                if (code.equals(string(error.get("code")))) {
                    return true;
                }
            }
        }
        return false;
    }

    private static String string(JsonNode value) {
        return value != null && value.isString() ? value.asString() : null;
    }

    /** Null when the provider's numbers are missing or cannot be believed: the reservation then stands. */
    private static AiUsage usage(JsonNode usage) {
        if (usage == null || !usage.isObject()) {
            return null;
        }
        Long input = tokens(usage.get("total_input_tokens"), null);
        Long output = tokens(usage.get("total_output_tokens"), null);
        Long thought = tokens(usage.get("total_thought_tokens"), 0L);
        Long total = tokens(usage.get("total_tokens"), 0L);
        return input == null || output == null || thought == null || total == null
                ? null
                : new AiUsage(input, output, thought, total);
    }

    private static Long tokens(JsonNode value, Long absent) {
        if (value == null || value.isNull()) {
            return absent;
        }
        if (!value.isIntegralNumber() || !value.canConvertToLong()) {
            return null;
        }
        long count = value.longValue();
        return count < 0 || count > MAX_TOKENS ? null : count;
    }
}
