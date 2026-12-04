import { createContext, useContext } from 'react';

import type { LiveStatus } from './connection';

export type Live = { status: LiveStatus; refresh: () => void };

export const LiveContext = createContext<Live>({ status: 'ok', refresh: () => {} });

/** The live updates of the trip around the caller; always `ok` outside a trip. */
export const useLive = () => useContext(LiveContext);
