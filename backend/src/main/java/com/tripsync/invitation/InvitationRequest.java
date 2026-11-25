package com.tripsync.invitation;

import com.tripsync.user.InvalidUsernameException;
import com.tripsync.user.Usernames;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * The POST body of an invitation: EXACTLY ONE of {@code email} or {@code username} (a missing key and an
 * explicit null are the same: absent). Exactly one of the two components is non-null.
 *
 * <p>Body parsing is lenient like PATCH: any JSON object, unknown keys (invitedBy, inviteeUserId, status...) are
 * ignored (but a key repeated within the object, whatever its name, and any token after the first JSON value
 * are ambiguous and rejected as a malformed body: Jackson's duplicate-key check is not scopable to one key).
 * It runs only after the caller was proven to be the trip's owner, so a non-owner never learns anything about
 * validation. Messages are fixed texts and never repeat the input. The body is handled as bytes (strict UTF-8
 * by the JSON parser), never as a String bound by Spring MVC, whose DEBUG log would print it.
 *
 * <p>The email is normalized here ({@link InvitationEmails}). The username is only checked to be a string: its
 * rules are applied by {@link #canonicalUsername()}, which the service calls AFTER the username throttle.
 *
 * @param email the normalized email, or null for a username invitation
 * @param username the username exactly as sent, or null for an email invitation
 */
record InvitationRequest(String email, String username) {

    static final String USERNAME_FIELD = "username";

    /** @throws InvitationValidationException 400 malformed body, not exactly one identity, or an unusable email */
    static InvitationRequest parse(ObjectMapper json, byte[] body) {
        if (body == null || body.length == 0 || body.length > InvitationEmails.MAX_BODY_BYTES) {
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
        String email = text(root, InvitationEmails.FIELD);
        String username = text(root, USERNAME_FIELD);
        if (email != null && username != null) {
            throw InvitationValidationException.field(USERNAME_FIELD, "must not be sent together with email");
        }
        if (username != null) {
            return new InvitationRequest(null, username);
        }
        // Neither: reported on email, as before usernames existed.
        return new InvitationRequest(InvitationEmails.normalize(email), null);
    }

    private static String text(JsonNode root, String field) {
        JsonNode value = root.get(field);
        if (value == null || value.isNull()) {
            return null;
        }
        if (!value.isString()) {
            throw InvitationValidationException.field(field, "must be a string");
        }
        return value.asString();
    }

    /**
     * The username to look up, for the invitation path only: ASCII whitespace trimmed and A-Z lower-cased
     * ({@link Usernames#normalize}), then ONE leading {@code @} removed, then the username rules. Non-ASCII is
     * rejected, never folded.
     *
     * @throws InvitationValidationException 400 on field {@code username}; never contains the input
     */
    String canonicalUsername() {
        String name;
        try {
            name = Usernames.normalize(username);
        } catch (InvalidUsernameException e) {
            throw invalidUsername();
        }
        if (name.startsWith("@")) {
            name = name.substring(1);
        }
        if (!Usernames.isCanonical(name)) {
            throw invalidUsername();
        }
        return name;
    }

    private static InvitationValidationException invalidUsername() {
        return InvitationValidationException.field(USERNAME_FIELD, "must be a valid username");
    }

    /** Neither the email nor the username may reach a log. */
    @Override
    public String toString() {
        return "InvitationRequest[redacted]";
    }
}
