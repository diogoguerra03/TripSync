/**
 * Two projects, run together by `pnpm test`:
 *
 * - `native`: every `*.test.ts(x)`, with React Native's test renderer. Most tests belong here.
 * - `web`: only `*.dom.test.tsx`, with react-native-web in jsdom, for what exists only in a real
 *   DOM: ARIA attributes, keyboard events, focus. jsdom has no layout, no CSS cascade and no
 *   per-history-entry titles, so it does not replace checking in a browser.
 */
const shared = {
  moduleNameMapper: { '\\.css$': '<rootDir>/jest.styleMock.js', '^@/(.*)$': '<rootDir>/src/$1' },
  setupFiles: ['<rootDir>/jest.setup.js'],
  setupFilesAfterEnv: ['<rootDir>/jest.afterEnv.js'],
};

module.exports = {
  projects: [
    {
      ...shared,
      displayName: 'native',
      preset: 'jest-expo',
      testPathIgnorePatterns: ['/node_modules/', '\\.dom\\.test\\.tsx$'],
    },
    {
      ...shared,
      displayName: 'web',
      preset: 'jest-expo/web',
      testMatch: ['<rootDir>/src/**/*.dom.test.tsx'],
    },
  ],
};
