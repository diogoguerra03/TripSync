package com.tripsync.invitation;

import com.tripsync.auth.EmailRules;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Parses the POST body and normalizes the invitee email. Normalization is {@link EmailRules#normalizeOrNull}
 * (strip, NFC, lower-case with Locale.ROOT, NFC again; at most 320 characters; exactly one '@' with something
 * on both sides; no control, format, separator or unpaired-surrogate code points; no whitespace) plus a ban on
 * every Unicode space separator (NBSP, ideographic space, ...), which {@code Character.isWhitespace} lets
 * through. Look-alike letters from other scripts are NOT folded: they are different emails.
 *
 * <p>Body parsing is lenient like PATCH: any JSON object, unknown keys (invitedBy, ownerId, status...) are
 * ignored (but a key repeated within the object, whatever its name, and any token after the first JSON value
 * are ambiguous and rejected as a malformed body: Jackson's duplicate-key check is not scopable to one key),
 * {@code email} must be a JSON string; missing, null and blank are rejected. It runs only after the
 * caller was proven to be the trip's owner, so a non-owner never learns anything about validation. Messages
 * are fixed texts and never repeat the input. The body is handled as bytes (strict UTF-8 by the JSON parser),
 * never as a String bound by Spring MVC, whose DEBUG log would print it.
 */
final class InvitationEmails {

    static final String FIELD = "email";

    /** A generous cap on the whole body so that an absurd payload is not even parsed. */
    static final int MAX_BODY_BYTES = 8192;

    private InvitationEmails() {
    }

    /** @throws InvitationValidationException 400 for a malformed body or an unusable email */
    static String fromBody(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > MAX_BODY_BYTES) {
            throw InvitationValidationException.malformedBody();
        }
        JsonNode root;
        try {
            root = json.reader(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(body);
        } catch (JacksonException e) {
            throw InvitationValidationException.malformedBody();
        }
        if (root == null || !root.isObject()) {
            throw InvitationValidationException.malformedBody();
        }
        JsonNode email = root.get(FIELD);
        if (email == null || email.isNull()) {
            throw InvitationValidationException.field(FIELD, "must not be blank");
        }
        if (!email.isString()) {
            throw InvitationValidationException.field(FIELD, "must be a string");
        }
        return normalize(email.asString());
    }

    /** @return the normalized email, as stored and compared */
    static String normalize(String raw) {
        if (raw == null || raw.isBlank()) {
            throw InvitationValidationException.field(FIELD, "must not be blank");
        }
        if (raw.length() > EmailRules.MAX_EMAIL_LENGTH * 2) { // before any Unicode work on a huge string
            throw InvitationValidationException.field(FIELD, "must be at most 320 characters");
        }
        String normalized = EmailRules.normalizeOrNull(raw);
        if (normalized == null) {
            throw InvitationValidationException.field(FIELD,
                    raw.strip().length() > EmailRules.MAX_EMAIL_LENGTH ? "must be at most 320 characters"
                            : "must be a valid email address");
        }
        if (normalized.codePoints().anyMatch(cp -> Character.isSpaceChar(cp) || Character.isWhitespace(cp))) {
            throw InvitationValidationException.field(FIELD, "must be a valid email address");
        }
        return normalized;
    }
}
