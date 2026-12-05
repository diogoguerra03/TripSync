/** What an auth server sends back: in the query, or in the fragment (`#` in the router's params). */
export type CallbackParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function callbackParam(params: CallbackParams): (name: string) => string | undefined {
  const fragment = new URLSearchParams(first(params['#'])?.replace(/^#/, '') ?? '');
  return (name) => first(params[name]) || fragment.get(name) || undefined;
}
