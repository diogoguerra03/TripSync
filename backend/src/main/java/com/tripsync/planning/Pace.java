package com.tripsync.planning;

import java.util.Locale;

/**
 * How full a day of suggestions may be (prepared for Phase 12.4; the same numbers the model evaluation used). A closed
 * table: what a client sends selects a pace, never a number.
 */
public enum Pace {
    RELAXED(2), BALANCED(3), INTENSIVE(4);

    private final int perDay;

    Pace(int perDay) {
        this.perDay = perDay;
    }

    /** The most places in one day. */
    public int perDay() {
        return perDay;
    }

    public String wireName() {
        return name().toLowerCase(Locale.ROOT);
    }
}
