package com.tripsync.expense;

import java.util.UUID;

/**
 * What became of a creation. {@code RECORDED}: it exists. {@code DELETED}: it was recorded and then deleted.
 * {@code CANCELLED}: it was not recorded and, from now on, never will be. {@code id} is the record's, or null.
 */
public record CancellationResponse(Outcome outcome, UUID id) {

    public enum Outcome {
        RECORDED,
        DELETED,
        CANCELLED
    }
}
