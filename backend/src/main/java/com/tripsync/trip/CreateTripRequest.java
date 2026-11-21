package com.tripsync.trip;

import com.tripsync.common.StrictLocalDateDeserializer;
import com.tripsync.common.StrictStringDeserializer;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.LocalDate;
import tools.jackson.databind.annotation.JsonDeserialize;

/**
 * Body of POST /api/v1/trips. Other JSON properties (ownerId, id, ...) are ignored: the owner is always
 * the token subject. Text must be a JSON string, dates a JSON string yyyy-MM-dd.
 */
@ValidTripDates
public record CreateTripRequest(
        @NotBlank @ValidTripField(ValidTripField.Kind.LINE)
        @JsonDeserialize(using = StrictStringDeserializer.class) String name,
        @NotBlank @ValidTripField(ValidTripField.Kind.LINE)
        @JsonDeserialize(using = StrictStringDeserializer.class) String destinationCity,
        @NotBlank @ValidTripField(ValidTripField.Kind.COUNTRY)
        @JsonDeserialize(using = StrictStringDeserializer.class) String destinationCountry,
        @NotNull @ValidTripField(ValidTripField.Kind.DATE)
        @JsonDeserialize(using = StrictLocalDateDeserializer.class) LocalDate startDate,
        @NotNull @ValidTripField(ValidTripField.Kind.DATE)
        @JsonDeserialize(using = StrictLocalDateDeserializer.class) LocalDate endDate,
        @ValidTripField(ValidTripField.Kind.DESCRIPTION)
        @JsonDeserialize(using = StrictStringDeserializer.class) String description) {

    /** Normalise first so validation sees, and the service stores, the same values. */
    public CreateTripRequest {
        name = TripFields.normalizeLine(name);
        destinationCity = TripFields.normalizeLine(destinationCity);
        destinationCountry = TripFields.normalizeCountry(destinationCountry);
        description = TripFields.normalizeDescription(description);
    }
}
