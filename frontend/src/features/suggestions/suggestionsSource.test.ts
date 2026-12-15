const fs = jest.requireActual('node:fs');
const path = jest.requireActual('node:path');

declare const __dirname: string;

/**
 * The proposal token is a secret of the dialog that holds it. These are the places it could leak
 * through, looked for in the code of the feature itself.
 */
const files = [
  path.join(__dirname, '..', '..', 'api', 'suggestions.ts'),
  ...fs
    .readdirSync(__dirname)
    .filter((f: string) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f: string) => path.join(__dirname, f)),
];

describe('the code of suggestions', () => {
  it('is more than one file', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it.each(files.map((f: string) => [path.basename(f), fs.readFileSync(f, 'utf8')]))(
    '%s stores, logs and reports nothing',
    (_name, source) => {
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(code).not.toMatch(/localStorage|sessionStorage|AsyncStorage|SecureStore|indexedDB/);
      expect(code).not.toMatch(/console\.|analytics|track\(|logEvent|Sentry|reportError/i);
      // Nothing of a proposal is put in an address or a query key.
      expect(code).not.toMatch(/queryKey:[^\n]*(token|proposal)/i);
      expect(code).not.toMatch(/setQueryData[^\n]*(token|proposal)/i);
    },
  );
});
