package com.tripsync.trip;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.tripsync.common.StrictLocalDateDeserializer;
import com.tripsync.common.StrictStringDeserializer;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.Set;
import tools.jackson.databind.annotation.JsonDeserialize;

/**
 * Body of PATCH /api/v1/trips/{id}. Remembers which keys were present, so an absent key (leave the value
 * alone) differs from an explicit {@code null} (clear it; only the description can be cleared, for the
 * other fields null is rejected by validation). Setters are the only way Jackson fills it; every setter
 * normalises like {@link CreateTripRequest} does and records the key.
 *
 * <p>Any other key (id, ownerId, createdAt, updatedAt, ...) is ignored: those are never modifiable.
 * Text must be a JSON string and dates a JSON string yyyy-MM-dd (same strict deserializers as POST).
 * Validation of the merged result happens in {@link TripService#update}, after the ownership check.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public class PatchTripRequest {

    static final String NAME = "name";
    static final String DESTINATION_CITY = "destinationCity";
    static final String DESTINATION_COUNTRY = "destinationCountry";
    static final String START_DATE = "startDate";
    static final String END_DATE = "endDate";
    static final String DESCRIPTION = "description";

    private final Set<String> present = new HashSet<>();
    private String name;
    private String destinationCity;
    private String destinationCountry;
    private LocalDate startDate;
    private LocalDate endDate;
    private String description;

    @JsonDeserialize(using = StrictStringDeserializer.class)
    public void setName(String name) {
        this.name = TripFields.normalizeLine(name);
        present.add(NAME);
    }

    @JsonDeserialize(using = StrictStringDeserializer.class)
    public void setDestinationCity(String destinationCity) {
        this.destinationCity = TripFields.normalizeLine(destinationCity);
        present.add(DESTINATION_CITY);
    }

    @JsonDeserialize(using = StrictStringDeserializer.class)
    public void setDestinationCountry(String destinationCountry) {
        this.destinationCountry = TripFields.normalizeCountry(destinationCountry);
        present.add(DESTINATION_COUNTRY);
    }

    @JsonDeserialize(using = StrictLocalDateDeserializer.class)
    public void setStartDate(LocalDate startDate) {
        this.startDate = startDate;
        present.add(START_DATE);
    }

    @JsonDeserialize(using = StrictLocalDateDeserializer.class)
    public void setEndDate(LocalDate endDate) {
        this.endDate = endDate;
        present.add(END_DATE);
    }

    /** null, empty and blank all clear the description. */
    @JsonDeserialize(using = StrictStringDeserializer.class)
    public void setDescription(String description) {
        this.description = TripFields.normalizeDescription(description);
        present.add(DESCRIPTION);
    }

    // Deliberately not get/is-prefixed: Jackson must not see these as properties.

    boolean has(String key) {
        return present.contains(key);
    }

    boolean hasNoFields() {
        return present.isEmpty();
    }

    String name() {
        return name;
    }

    String destinationCity() {
        return destinationCity;
    }

    String destinationCountry() {
        return destinationCountry;
    }

    LocalDate startDate() {
        return startDate;
    }

    LocalDate endDate() {
        return endDate;
    }

    String description() {
        return description;
    }
}
