package com.tripsync.planning;

import java.util.List;

/**
 * @param insights  in {@link Insight.Code} order, then by day
 * @param total     how many there are, those left out included
 * @param truncated whether some were left out
 */
record InsightsResponse(List<Insight> insights, int total, boolean truncated) {
}
