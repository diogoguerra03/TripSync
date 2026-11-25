package com.tripsync.invitation;

import com.tripsync.auth.EmailRules;

/**
 * Normalizes an invitee email (the body itself is parsed by {@link InvitationRequest}). Normalization is
 * {@link EmailRules#normalizeOrNull} (strip, NFC, lower-case with Locale.ROOT, NFC again; at most 320
 * characters; exactly one '@' with something on both sides; no control, format, separator or unpaired-surrogate
 * code points; no whitespace) plus a ban on every Unicode space separator (NBSP, ideographic space, ...), which
 * {@code Character.isWhitespace} lets through. Look-alike letters from other scripts are NOT folded: they are
 * different emails. Messages are fixed texts and never repeat the input.
 */
final class InvitationEmails {

    static final String FIELD = "email";

    /** A generous cap on the whole body so that an absurd payload is not even parsed. */
    static final int MAX_BODY_BYTES = 8192;

    private InvitationEmails() {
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
