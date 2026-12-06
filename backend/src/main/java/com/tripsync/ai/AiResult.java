package com.tripsync.ai;

import tools.jackson.databind.JsonNode;

/**
 * An answer that has the requested shape. Having the shape says nothing about its content, which stays untrusted
 * text of a model: whoever uses it checks what it refers to and cleans what it shows.
 *
 * @param output a JSON object that matches the request's schema
 * @param usage what the provider says it used, or null when it did not say
 */
public record AiResult(JsonNode output, AiUsage usage) {

    /** Never prints the content. */
    @Override
    public String toString() {
        return "AiResult[redacted, usage=" + usage + "]";
    }
}
