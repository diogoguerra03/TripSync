package com.tripsync.user;

import com.tripsync.common.StrictStringDeserializer;
import jakarta.validation.constraints.NotBlank;
import tools.jackson.databind.annotation.JsonDeserialize;

/** Only displayName is editable; other JSON properties (id, email, ...) are ignored. */
public record UpdateProfileRequest(
        @NotBlank @ValidDisplayName @JsonDeserialize(using = StrictStringDeserializer.class) String displayName) {

    /** Normalise (spaces to U+0020, strip) first so validation sees, and the service stores, the same value. */
    public UpdateProfileRequest {
        displayName = DisplayNames.normalize(displayName);
    }
}
