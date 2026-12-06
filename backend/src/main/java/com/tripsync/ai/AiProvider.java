package com.tripsync.ai;

/**
 * One text-generation provider that answers with JSON of a given shape. Package-private on purpose: the rest of the
 * application can only reach it through {@link AiService}, which applies the limits.
 */
interface AiProvider {

    /** False when the feature is switched off or has no key: {@link #prepare} then fails. */
    boolean available();

    /**
     * Builds what would be sent. Nothing is sent.
     *
     * @throws AiProviderException the request cannot be built or is too large
     */
    Call prepare(AiRequest request);

    /** One prepared request, to be sent at most once. */
    interface Call {

        /** Size of what will be sent, in bytes. */
        int requestBytes();

        /**
         * Sends it, once: no retry.
         *
         * @throws AiProviderException the provider failed or its answer cannot be used
         */
        AiResult send();
    }
}
