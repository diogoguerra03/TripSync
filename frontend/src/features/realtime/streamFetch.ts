/** Web: the browser's own fetch streams response bodies. */
export const streamFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
