package com.tripsync.ai;

/**
 * What can safely be said about a failed exchange with the provider. Every value is a number or a short token of a
 * closed alphabet: never a message, a body, a header of the request, an input or the key. A value that does not fit is
 * dropped, not trimmed.
 *
 * @param httpStatus the status of the answer; null when no answer arrived (deadline, network)
 * @param interactionStatus the {@code status} of the interaction ("failed", "cancelled"...), or null
 * @param errorCode the provider's error code word, or null
 * @param requestId the provider's identifier of the request or interaction, or null
 */
public record AiDiagnostics(Integer httpStatus, String interactionStatus, String errorCode, String requestId) {

    static final AiDiagnostics NONE = new AiDiagnostics(null, null, null, null);

    private static final String WORD = "[a-z][a-z_]{0,63}";
    private static final String IDENTIFIER = "[A-Za-z0-9._:/;=\\-]{1,128}";

    public AiDiagnostics {
        interactionStatus = fitting(interactionStatus, WORD);
        errorCode = fitting(errorCode, WORD);
        requestId = fitting(requestId, IDENTIFIER);
    }

    private static String fitting(String value, String shape) {
        return value != null && value.matches(shape) ? value : null;
    }
}
