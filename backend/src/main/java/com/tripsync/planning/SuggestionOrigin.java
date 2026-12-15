package com.tripsync.planning;

/** Who chose a suggestion, so that nothing downstream presents one as the other. */
public enum SuggestionOrigin {
    /** A model chose among the candidates. */
    AI,
    /** Fixed rules chose; no model and no provider was involved. */
    DETERMINISTIC
}
