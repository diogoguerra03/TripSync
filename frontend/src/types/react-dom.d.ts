// The only part of react-dom the app uses directly (web files), without adding its type package.
declare module 'react-dom' {
  import type { ReactNode, ReactPortal } from 'react';

  export function createPortal(children: ReactNode, container: unknown): ReactPortal;
}
