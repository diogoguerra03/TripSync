package com.tripsync.planning;

/** What applying an order did. */
record DayOrderApplication(Outcome outcome) {

    enum Outcome {
        /** The snapshot was current, the order obeyed the rules and it has now been written. */
        APPLIED,
        /**
         * The day was already in the order asked for, so nothing was written. It says nothing about the snapshot:
         * the suggestion the order came from may be long out of date.
         */
        ALREADY_IN_PLACE
    }
}
