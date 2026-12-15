package com.tripsync.snapshot;

/** A snapshot operation that could not complete. Carries a bare category only: never a URL, a header, a body or a name. */
public final class SnapshotException extends RuntimeException {

    private final String category;

    public SnapshotException(String category) {
        super(category, null, false, false);
        this.category = category;
    }

    public String category() {
        return category;
    }
}
