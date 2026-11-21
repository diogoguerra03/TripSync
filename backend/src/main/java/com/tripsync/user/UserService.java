package com.tripsync.user;

import java.util.Map;
import org.springframework.stereotype.Service;

/**
 * Transaction policy: no ambient transaction. Each repository call is its own short transaction (the
 * writes are single atomic SQL statements, see {@link UserRepository}) and each read after a write
 * runs in a fresh persistence context, so it always sees the committed row, whether this request or a
 * concurrent one wrote it. Calling it inside an outer transaction also works (the modifying queries
 * flush and clear the persistence context), but is not needed.
 */
@Service
public class UserService {

    static final String FALLBACK_NAME = "Traveler";

    private final UserRepository users;

    UserService(UserRepository users) {
        this.users = users;
    }

    /** Returns the caller's profile, creating it on first use. Never overwrites a stored display name. */
    User getOrProvision(CurrentIdentity who) {
        User user = users.findById(who.id()).orElseGet(() -> provision(who));
        if (!user.getEmail().equals(who.email())) {
            // The identity provider owns the email; display_name is untouched.
            users.updateEmail(who.id(), who.email());
            user = reload(who);
        }
        return user;
    }

    /**
     * The controller already validates, so invalid input here is a programming error: it is rejected
     * with a fixed message (never the name) before any repository call and surfaces as the generic 500.
     * The value is normalised here (idempotent) so a non-normalised name can never be stored.
     */
    User updateDisplayName(CurrentIdentity who, String displayName) {
        String name = DisplayNames.normalize(displayName);
        if (DisplayNames.problem(name) != null) {
            throw new IllegalArgumentException("Invalid display name");
        }
        User user = getOrProvision(who);
        if (user.getDisplayName().equals(name)) {
            return user; // no change: leave updated_at alone
        }
        users.updateDisplayName(who.id(), name);
        return reload(who);
    }

    private User provision(CurrentIdentity who) {
        // Returns 0 when a concurrent request created the row first; either way re-read the winner.
        users.insertIfAbsent(who.id(), who.email(), initialDisplayName(who));
        return reload(who);
    }

    private User reload(CurrentIdentity who) {
        return users.findById(who.id()).orElseThrow(() -> new IllegalStateException("User row missing"));
    }

    /**
     * First usable value in the documented precedence; unusable claims are skipped, never repaired.
     * Every candidate goes through {@link DisplayNames#fromClaim}, and the fallback is a valid constant.
     */
    static String initialDisplayName(CurrentIdentity who) {
        Map<String, Object> claims = who.claims();
        String[] candidates = {
            nested(claims, "user_metadata", "full_name"),
            nested(claims, "user_metadata", "name"),
            string(claims.get("name")),
            string(claims.get("full_name")),
            localPart(who.email())
        };
        for (String candidate : candidates) {
            String name = DisplayNames.fromClaim(candidate);
            if (name != null) {
                return name;
            }
        }
        return FALLBACK_NAME;
    }

    private static String nested(Map<String, Object> claims, String parent, String key) {
        return claims.get(parent) instanceof Map<?, ?> map ? string(map.get(key)) : null;
    }

    private static String string(Object value) {
        return value instanceof String s ? s : null;
    }

    private static String localPart(String email) {
        int at = email.lastIndexOf('@');
        return at > 0 ? email.substring(0, at) : null;
    }
}
