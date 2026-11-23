package com.tripsync.auth;

import java.text.Normalizer;
import java.util.Locale;

/**
 * Sanity rules and normalization for emails: the one Supabase reports, and (public since 4.3B-1) the ones
 * typed by a trip owner as invitees and the ones of existing users they are compared with, so both sides use
 * exactly the same normalization. The code point rule intentionally DUPLICATES
 * {@code com.tripsync.user.CurrentIdentity} (package-private there) rather than widening that class;
 * stage 4.3B-2 can consolidate both into one shared place.
 */
public final class EmailRules {

    /** Matches users.email varchar(320). */
    public static final int MAX_EMAIL_LENGTH = 320;

    private EmailRules() {
    }

    /**
     * @return the normalized email (strip + NFC + lower-case, Locale.ROOT) or null when the raw value is
     *     not a usable email.
     */
    public static String normalizeOrNull(String raw) {
        if (!isUsable(raw)) {
            return null;
        }
        // Lower-casing can in principle produce sequences that are no longer NFC, so normalize again.
        String normalized = Normalizer.normalize(
                Normalizer.normalize(raw.strip(), Normalizer.Form.NFC).toLowerCase(Locale.ROOT), Normalizer.Form.NFC);
        return isUsable(normalized) ? normalized : null;
    }

    private static boolean isUsable(String email) {
        if (email == null || email.isBlank() || email.length() > MAX_EMAIL_LENGTH) {
            return false;
        }
        if (email.codePoints().anyMatch(EmailRules::isUnusableCodePoint)) {
            return false;
        }
        String s = email.strip();
        int at = s.indexOf('@');
        // Basic shape only (Supabase already validated the address): one local part, '@', one domain, no spaces.
        return at > 0 && at < s.length() - 1 && s.indexOf('@', at + 1) < 0
                && s.codePoints().noneMatch(Character::isWhitespace);
    }

    /** Control, unpaired surrogate, format and line/paragraph separator code points (see CurrentIdentity). */
    private static boolean isUnusableCodePoint(int cp) {
        return switch (Character.getType(cp)) {
            case Character.CONTROL, Character.SURROGATE, Character.FORMAT,
                    Character.LINE_SEPARATOR, Character.PARAGRAPH_SEPARATOR -> true;
            default -> false;
        };
    }
}
