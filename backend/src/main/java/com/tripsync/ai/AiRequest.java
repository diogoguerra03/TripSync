package com.tripsync.ai;

import java.util.Objects;

/**
 * What is asked of the provider. Whoever builds it decides what leaves this application: it is sent as it is.
 *
 * @param systemInstruction the fixed rules of the task
 * @param input the data of this one request
 * @param schema the shape the answer must have
 */
public record AiRequest(String systemInstruction, String input, AiSchema.Obj schema) {

    public AiRequest {
        Objects.requireNonNull(systemInstruction, "systemInstruction");
        Objects.requireNonNull(input, "input");
        Objects.requireNonNull(schema, "schema");
    }

    /** Never prints the content, which may describe somebody's trip. */
    @Override
    public String toString() {
        return "AiRequest[redacted]";
    }
}
