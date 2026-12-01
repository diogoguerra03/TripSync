// Device storage does not carry from one test to the next.
beforeEach(() => {
  globalThis.mockSecureStore?.clear();
  globalThis.localStorage?.clear?.();
});
