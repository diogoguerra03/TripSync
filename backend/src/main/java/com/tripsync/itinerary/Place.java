package com.tripsync.itinerary;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Objects;

/**
 * The optional geographic location of an activity, exactly as it is stored and returned. It is written and cleared
 * as a whole: there is no partial change.
 *
 * <p>Coordinates are WGS 84 degrees, kept to six decimals (about 11 cm) and never as negative zero, so that two
 * places that would be stored alike are equal and resubmitting one changes nothing. {@code placeId} and
 * {@code attribution} are optional; all of it, {@code source} included, is what the client said, not evidence.
 * The attribution is plain text and may name any data source.
 *
 * <p>Ranges and text rules are checked BEFORE a Place is made ({@link ActivityRequest} for clients, the places
 * search for provider results), so that an out of range value is refused rather than rounded into range.
 *
 * <p>Public for the places search, whose suggestions have to be exactly what an activity accepts back; the limits
 * of the two location texts of an activity are here for the same reason.
 */
public record Place(double latitude, double longitude, PlaceSource source, String placeId, String attribution) {

    public static final double MAX_LATITUDE = 90;
    public static final double MAX_LONGITUDE = 180;
    public static final int MAX_PLACE_ID = 512;
    public static final int MAX_ATTRIBUTION = 300;
    public static final int MAX_LOCATION_NAME = 100;
    public static final int MAX_ADDRESS = 300;

    public Place {
        Objects.requireNonNull(source, "source");
        latitude = sixDecimals(latitude);
        longitude = sixDecimals(longitude);
    }

    /** Whether a coordinate is from -limit to limit; false for NaN and the infinities. */
    public static boolean isWithin(double value, double limit) {
        return value >= -limit && value <= limit;
    }

    /** BigDecimal has no negative zero, so neither does the result. Refuses NaN and the infinities. */
    private static double sixDecimals(double value) {
        return BigDecimal.valueOf(value).setScale(6, RoundingMode.HALF_UP).doubleValue();
    }

    /** Where someone is going is user data: none of it reaches a log. */
    @Override
    public String toString() {
        return "Place[redacted]";
    }
}
