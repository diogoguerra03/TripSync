import { fetch as expoFetch } from 'expo/fetch';

/** Native: React Native's fetch does not stream; Expo's does. */
export const streamFetch = expoFetch as unknown as typeof fetch;
