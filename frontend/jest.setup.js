// Component tests render without a SafeAreaProvider.
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaProvider: ({ children }) => children,
}));

// An in-memory keychain: unsettled submissions are noted there on native.
jest.mock('expo-secure-store', () => {
  const items = (globalThis.mockSecureStore = new Map());
  return {
    getItemAsync: async (key) => items.get(key) ?? null,
    setItemAsync: async (key, value) => void items.set(key, value),
    deleteItemAsync: async (key) => void items.delete(key),
  };
});

// Live updates stay off in suites that are not about them (a stream, its retries and its polling
// would read behind their backs). Suites that test them mock this module themselves or load the real one.
jest.mock('@/features/realtime/useAppVisible', () => ({ useAppVisible: () => false }));

// TanStack Query keeps a cached query for five minutes after its last use (gcTime). In a test that
// timer would outlive the test and hold the worker open ("A worker process has failed to exit
// gracefully"). The same timers, unreferenced: they still run (and fake timers still replace them,
// as the global is read at each call), but they no longer keep the process alive.
{
  const { timeoutManager } = require('@tanstack/react-query');
  const loose = (id) => {
    if (id && typeof id === 'object' && typeof id.unref === 'function') id.unref();
    return id;
  };
  timeoutManager.setTimeoutProvider({
    setTimeout: (callback, delay) => loose(setTimeout(callback, delay)),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (callback, delay) => loose(setInterval(callback, delay)),
    clearInterval: (id) => clearInterval(id),
  });
}
