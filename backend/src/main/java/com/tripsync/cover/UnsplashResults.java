package com.tripsync.cover;

import static com.tripsync.cover.CoverProviderException.Category.MALFORMED;
import static com.tripsync.cover.CoverProviderException.Category.UNUSABLE_PHOTO;

import com.tripsync.common.TextRules;
import com.tripsync.trip.TripCover;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Reads the provider's answers, keeping only what a cover needs: {@code id}, {@code urls.raw}, {@code user.name},
 * {@code user.links.html}, {@code links.html}, {@code alt_description} and, for one photograph,
 * {@code links.download_location}. A search result missing or spoiling a required one is left out. The
 * photographer's name is a credit: apart from the spacing it is kept exactly (joiners included, which some names
 * need) or the photograph is not used. The alternative text is only a description, and is cleaned up.
 *
 * <p>The provider documents no field that marks Unsplash+ (paid) photographs, so none is looked for; an image
 * outside {@code images.unsplash.com} is refused like any other unexpected address.
 */
final class UnsplashResults {

    static final Pattern PHOTO_ID = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final int MAX_NAME = 200;
    private static final int MAX_ALT = 300;
    private static final JsonMapper JSON = new JsonMapper();

    private UnsplashResults() {
    }

    static CoverProvider.SearchPage search(byte[] body) {
        JsonNode root = tree(body);
        JsonNode results = root.path("results");
        JsonNode totalPages = root.path("total_pages");
        if (!results.isArray() || !totalPages.isIntegralNumber() || !totalPages.canConvertToLong()) {
            throw new CoverProviderException(MALFORMED);
        }
        List<TripCover> items = new ArrayList<>();
        for (JsonNode result : results) {
            TripCover cover = cover(result);
            if (cover != null && items.size() < CoverProvider.PAGE_SIZE) {
                items.add(cover);
            }
        }
        int pages = (int) Math.max(0, Math.min(totalPages.asLong(), CoverProvider.MAX_PAGE));
        return new CoverProvider.SearchPage(List.copyOf(items), pages);
    }

    /** The photograph that was asked for, whole; anything less is {@code UNUSABLE_PHOTO}. */
    static CoverProvider.SelectedPhoto photo(byte[] body, String photoId) {
        JsonNode root = tree(body);
        TripCover cover = cover(root);
        if (cover == null || !cover.photoId().equals(photoId)) {
            throw new CoverProviderException(UNUSABLE_PHOTO);
        }
        URI download = UnsplashUrls.download(text(root.path("links").path("download_location")), photoId);
        if (download == null) {
            throw new CoverProviderException(UNUSABLE_PHOTO);
        }
        return new CoverProvider.SelectedPhoto(cover, download);
    }

    private static JsonNode tree(byte[] body) {
        JsonNode root;
        try {
            root = JSON.readTree(body);
        } catch (JacksonException e) {
            throw new CoverProviderException(MALFORMED);
        }
        if (root == null || !root.isObject()) {
            throw new CoverProviderException(MALFORMED);
        }
        return root;
    }

    private static TripCover cover(JsonNode photo) {
        String id = text(photo.path("id"));
        String image = UnsplashUrls.image(text(photo.path("urls").path("raw")));
        String name = creditName(text(photo.path("user").path("name")));
        String photographer = UnsplashUrls.page(text(photo.path("user").path("links").path("html")));
        String page = UnsplashUrls.page(text(photo.path("links").path("html")));
        if (id == null || !PHOTO_ID.matcher(id).matches() || image == null || name == null || photographer == null
                || page == null) {
            return null;
        }
        String alt = TextRules.sanitizeLine(text(photo.path("alt_description")), MAX_ALT);
        return new TripCover(TripCover.UNSPLASH, id, image, name, photographer, page, alt);
    }

    /** @return the name with ordinary spacing, or null when it is not acceptable as it stands */
    private static String creditName(String raw) {
        String name = TextRules.normalizeLine(raw);
        if (name == null || name.codePointCount(0, name.length()) > MAX_NAME) {
            return null;
        }
        // Zero-width non-joiner and joiner are part of how some names are written; every other rule applies.
        String others = name.replace("\u200C", "").replace("\u200D", "");
        return others.isEmpty() || TextRules.lineProblem(others, MAX_NAME) != null ? null : name;
    }

    private static String text(JsonNode node) {
        return node.isString() ? node.asString() : null;
    }
}
