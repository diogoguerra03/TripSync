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
