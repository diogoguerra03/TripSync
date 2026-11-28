package com.tripsync.trip;

import java.util.Objects;

/**
 * The cover photograph of a trip as it is stored: the provider's own URLs (no referral parameters), already
 * validated by whoever resolved them. Everything but the alternative text is required.
 */
public record TripCover(String provider, String photoId, String imageUrl, String photographerName,
        String photographerUrl, String photoUrl, String altText) {

    public static final String UNSPLASH = "UNSPLASH";

    public TripCover {
        Objects.requireNonNull(provider, "provider");
        Objects.requireNonNull(photoId, "photoId");
        Objects.requireNonNull(imageUrl, "imageUrl");
        Objects.requireNonNull(photographerName, "photographerName");
        Objects.requireNonNull(photographerUrl, "photographerUrl");
        Objects.requireNonNull(photoUrl, "photoUrl");
    }
}
