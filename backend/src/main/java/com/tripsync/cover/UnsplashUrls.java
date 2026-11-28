package com.tripsync.cover;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

/**
 * Which addresses from the provider are accepted. Every component is checked after parsing, never a prefix of the
 * text: https only, exactly the expected host as the whole authority (so no user, port, trailing dot or other
 * spelling), no fragment, a plain path, and only visible ASCII in the whole address.
 */
final class UnsplashUrls {

    static final String IMAGE_HOST = "images.unsplash.com";
    static final String PAGE_HOST = "unsplash.com";
    static final String API_HOST = "api.unsplash.com";

    static final int MAX_IMAGE_URL = 1000;
    static final int MAX_PAGE_URL = 500;
    private static final int MAX_API_URL = 1000;

    private UnsplashUrls() {
    }

    /** @return the address as given, or null when it is not acceptable */
    static String image(String url) {
        return parse(url, IMAGE_HOST, MAX_IMAGE_URL) == null ? null : url;
    }

    /** A public page: a photograph's or a photographer's. */
    static String page(String url) {
        return parse(url, PAGE_HOST, MAX_PAGE_URL) == null ? null : url;
    }

    /** The download-tracking address of exactly this photograph; its query (ixid) is kept. */
    static URI download(String url, String photoId) {
        URI uri = parse(url, API_HOST, MAX_API_URL);
        return uri != null && uri.getRawPath().equals("/photos/" + photoId + "/download") ? uri : null;
    }

    private static URI parse(String url, String host, int maxLength) {
        if (url == null || url.length() > maxLength || !url.chars().allMatch(c -> c > 0x20 && c < 0x7f)) {
            return null;
        }
        URI uri;
        try {
            uri = new URI(url);
        } catch (URISyntaxException e) {
            return null;
        }
        if (!url.startsWith("https://") || uri.isOpaque() || !host.equals(uri.getRawAuthority())
                || uri.getRawFragment() != null) {
            return null;
        }
        String path = uri.getRawPath();
        if (path == null || path.length() < 2 || path.contains("//")) {
            return null;
        }
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.contains("%2e") || lower.contains("%2f") || lower.contains("%5c")) {
            return null;
        }
        for (String segment : path.split("/")) {
            if (segment.equals(".") || segment.equals("..")) {
                return null;
            }
        }
        return uri;
    }
}
