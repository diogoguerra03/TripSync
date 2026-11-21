package com.tripsync.user;

import java.util.Map;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;

/** Caller identity taken exclusively from the validated JWT. */
record CurrentIdentity(UUID id, String email, Map<String, Object> claims) {

    /** Matches users.email varchar(320); UTF-16 length >= code points, so this never exceeds the column. */
    private static final int MAX_EMAIL_LENGTH = 320;

    static CurrentIdentity from(Jwt jwt) {
        UUID id;
        try {
            id = UUID.fromString(jwt.getSubject());
        } catch (RuntimeException e) { // null subject or not a UUID
            throw new InvalidIdentityException("Token subject is not a valid user id");
        }
        String email = jwt.getClaimAsString("email");
        if (email == null || email.isBlank() || email.length() > MAX_EMAIL_LENGTH
                || email.codePoints().anyMatch(CurrentIdentity::isUnusableCodePoint)) {
            throw new InvalidIdentityException("Token has no usable email claim");
        }
        return new CurrentIdentity(id, email, jwt.getClaims());
    }

    /**
     * Control characters (NUL cannot be stored in text), unpaired surrogates, line/paragraph separators and
     * format characters (zero-width, bidi controls/overrides, BOM, tags...) have no place in an email.
     * Ordinary letters of any script (IDN, accents, CJK, emoji) are fine.
     */
    private static boolean isUnusableCodePoint(int cp) {
        return switch (Character.getType(cp)) {
            case Character.CONTROL, Character.SURROGATE, Character.FORMAT,
                    Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> true;
            default -> false;
        };
    }

    /** Never print the email, subject or claims (they would end up in logs). */
    @Override
    public String toString() {
        return "CurrentIdentity[REDACTED]";
    }
}
