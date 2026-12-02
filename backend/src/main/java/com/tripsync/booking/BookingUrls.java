package com.tripsync.booking;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * The one rule for a booking's link. It is only ever stored and shown, never fetched, but it is opened by other
 * members, so it is strict:
 *
 * <ul>
 *   <li>at most 500 characters, ASCII printable only (no space, control, format or non-ASCII character: an
 *       international name must be sent in its percent- or punycode form);</li>
 *   <li>parses as a URI with scheme {@code https} (any case), no user info, and a host that is a DNS name of at least
 *       two labels (letters, digits, hyphens; no leading or trailing hyphen; at most 63 per label, 253 in all; a
 *       last label that is not all digits). IP literals (IPv4 and IPv6), {@code localhost} and single-label hosts are
 *       refused; a port, if given, is 1..65535;</li>
 *   <li>stored as scheme and host in lower case, an empty port dropped, path, query and fragment kept as sent.</li>
 * </ul>
 */
final class BookingUrls {

    static final int MAX_LENGTH = 500;

    private static final Pattern LABEL = Pattern.compile("[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?");

    private BookingUrls() {
    }

    /** @return the normalised link, or null when {@code raw} is not an acceptable one (stripped, non-empty) */
    static String normalize(String raw) {
        if (raw == null || raw.length() > MAX_LENGTH) {
            return null;
        }
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c < 0x21 || c > 0x7E) {
                return null;
            }
        }
        URI uri;
        try {
            uri = new URI(raw);
        } catch (URISyntaxException e) {
            return null;
        }
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null || !uri.isAbsolute()
                || uri.isOpaque()) {
            return null;
        }
        String host = uri.getHost();
        if (host == null || !validHost(host)) {
            return null;
        }
        int port = uri.getPort();
        if (port != -1 && (port < 1 || port > 65535)) {
            return null;
        }
        StringBuilder out = new StringBuilder("https://").append(host.toLowerCase(Locale.ROOT));
        if (port != -1) {
            out.append(':').append(port);
        }
        if (uri.getRawPath() != null) {
            out.append(uri.getRawPath());
        }
        if (uri.getRawQuery() != null) {
            out.append('?').append(uri.getRawQuery());
        }
        if (uri.getRawFragment() != null) {
            out.append('#').append(uri.getRawFragment());
        }
        String result = out.toString();
        return result.length() > MAX_LENGTH ? null : result;
    }

    private static boolean validHost(String host) {
        if (host.length() > 253 || host.startsWith("[") || host.endsWith(".")) {
            return false;
        }
        String[] labels = host.split("\\.", -1);
        if (labels.length < 2) {
            return false;
        }
        for (String label : labels) {
            if (!LABEL.matcher(label).matches()) {
                return false;
            }
        }
        String last = labels[labels.length - 1];
        return !last.chars().allMatch(Character::isDigit) && !"localhost".equalsIgnoreCase(last);
    }
}
