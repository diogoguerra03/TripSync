/**
 * The wait the server asked for before another request for suggestions. Its limits are per account,
 * not per trip. Suggestions and their proposals are never cached: they live in the dialog that asked.
 */
export const suggestionKeys = {
  wait: (userId: string | null) => ['suggestions', userId, '#wait'] as const,
};
