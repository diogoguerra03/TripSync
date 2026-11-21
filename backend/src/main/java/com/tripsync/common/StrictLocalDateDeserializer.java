package com.tripsync.common;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;

/**
 * Only a JSON string in the form yyyy-MM-dd is a date: no date-times, numbers, arrays, unpadded parts
 * ("2027-3-1") or impossible dates ("2027-02-30"; the STRICT resolver does not roll them over).
 */
public class StrictLocalDateDeserializer extends ValueDeserializer<LocalDate> {

    private static final DateTimeFormatter FORMAT =
            DateTimeFormatter.ISO_LOCAL_DATE.withResolverStyle(ResolverStyle.STRICT);

    @Override
    public LocalDate deserialize(JsonParser p, DeserializationContext ctxt) {
        if (p.currentToken() != JsonToken.VALUE_STRING) {
            return (LocalDate) ctxt.handleUnexpectedToken(LocalDate.class, p);
        }
        try {
            return LocalDate.parse(p.getString(), FORMAT);
        } catch (DateTimeParseException e) {
            // The offending text is deliberately not part of the message.
            return (LocalDate) ctxt.handleWeirdStringValue(LocalDate.class, "<redacted>", "expected yyyy-MM-dd");
        }
    }
}
