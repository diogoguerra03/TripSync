package com.tripsync.planning;

import java.util.Set;

/**
 * Who chooses among the candidates. The only one in use is {@link DeterministicSuggestions}.
 *
 * <p>This is where a model could be added later without changing the public answer: it would offer the model
 * {@link SuggestionPolicy#eligible}, take its answer through {@link SuggestionPlan#fromModel} (which marks the plan
 * {@link SuggestionOrigin#AI}) and fall back to the deterministic plan whenever the model is off, refused, unavailable
 * or wrong. Whether a model is used is the application's configuration, never the caller's request.
 */
@FunctionalInterface
interface SuggestionStrategy {

    /** @param days one to {@link SuggestionRules#MAX_DAYS} */
    SuggestionPlan suggest(CandidateSet candidates, Set<Interest> interests, int days, Pace pace);
}
