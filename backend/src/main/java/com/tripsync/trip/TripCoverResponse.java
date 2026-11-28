package com.tripsync.trip;

import com.tripsync.common.Referral;

/**
 * A cover as a client is given it, saved or found by a search. {@code imageUrl} is the provider's own (to be shown
 * directly from there, with sizing parameters added and the existing ones, {@code ixid} included, kept). Wherever
 * the image is shown it must be credited: the photographer ({@code photographerName} linked to
 * {@code photographerUrl}) and Unsplash (linked to {@code providerUrl}). The three links carry the referral
 * parameters already; {@code photoUrl} is the photo's own page.
 */
public record TripCoverResponse(String provider, String photoId, String imageUrl, String altText,
        String photographerName, String photographerUrl, String photoUrl, String providerUrl) {

    private static final String UNSPLASH_HOME = "https://unsplash.com/";

    /** @return null for no cover */
    public static TripCoverResponse from(TripCover cover) {
        if (cover == null) {
            return null;
        }
        return new TripCoverResponse(cover.provider(), cover.photoId(), cover.imageUrl(), cover.altText(),
                cover.photographerName(), Referral.add(cover.photographerUrl()), Referral.add(cover.photoUrl()),
                Referral.add(UNSPLASH_HOME));
    }
}
