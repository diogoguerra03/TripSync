package com.tripsync.user;

import jakarta.validation.constraints.NotBlank;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;

/** Only displayName is editable; other JSON properties (id, email, ...) are ignored. */
public record UpdateProfileRequest(
        @NotBlank @ValidDisplayName @JsonDeserialize(using = StrictStringDeserializer.class) String displayName) {

    /** Normalise (spaces to U+0020, strip) first so validation sees, and the service stores, the same value. */
    public UpdateProfileRequest {
        displayName = DisplayNames.normalize(displayName);
    }

    /** Jackson would otherwise coerce numbers/booleans to strings; only a JSON string is accepted. */
    static class StrictStringDeserializer extends ValueDeserializer<String> {
        @Override
        public String deserialize(JsonParser p, DeserializationContext ctxt) {
            if (p.currentToken() == JsonToken.VALUE_STRING) {
                return p.getString();
            }
            return (String) ctxt.handleUnexpectedToken(String.class, p);
        }
    }
}
