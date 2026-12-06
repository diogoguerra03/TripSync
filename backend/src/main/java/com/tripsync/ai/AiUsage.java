package com.tripsync.ai;

/**
 * Tokens of one request as the provider counted them. Thinking tokens are billed as output.
 *
 * @param totalTokens the provider's total, which may include tokens none of the others count
 */
public record AiUsage(long inputTokens, long outputTokens, long thoughtTokens, long totalTokens) {

    /** What counts against the budgets: never less than the sum of the parts. */
    long charged() {
        return Math.max(totalTokens, inputTokens + outputTokens + thoughtTokens);
    }
}
