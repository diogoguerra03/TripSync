import { createContext, useContext } from 'react';

/**
 * What a drag needs of the page that scrolls under it: where it is scrolled to, and a way to scroll
 * it. Provided by `Screen`; null where there is no such page (a dialog, a test).
 */
export type PageScroll = {
  offset: () => number;
  scrollBy: (dy: number) => void;
};

export const PageScrollContext = createContext<PageScroll | null>(null);

export const usePageScroll = () => useContext(PageScrollContext);
