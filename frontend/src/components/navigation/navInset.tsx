import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FLOATING_NAV_GAP, FLOATING_NAV_HEIGHT, useLayout } from '@/theme';

type NavInset = {
  /** Room a page keeps free at its bottom so that a floating bar never covers its end. */
  bottom: number;
  /** A floating bar says how much room it takes (until the returned function is called). */
  report: (key: string, height: number) => () => void;
};

const NavInsetContext = createContext<NavInset | null>(null);

/**
 * Around the screens that have a floating navigation bar (the tabs): pages read from it how much
 * room the bar takes at the bottom of the window, so the last item of a list, an empty state's
 * action or a form's button can always be scrolled above the bar.
 *
 * On narrow screens there is always one floating bar (the main one or a trip's), so the room is
 * never less than an empty bar takes, even for the frame between one bar going and the next one
 * reporting: pages do not jump while a bar is swapped. A bar that grows (an offline notice above
 * it) reports its real height. Wide screens have no floating bar.
 */
export function NavInsetProvider({ children }: { children: ReactNode }) {
  const { isWide } = useLayout();
  const insets = useSafeAreaInsets();
  const [reports, setReports] = useState<Record<string, number>>({});

  const report = useCallback((key: string, height: number) => {
    setReports((current) => (current[key] === height ? current : { ...current, [key]: height }));
    return () =>
      setReports((current) => {
        if (!(key in current)) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
  }, []);

  const baseline = isWide ? 0 : FLOATING_NAV_HEIGHT + FLOATING_NAV_GAP + insets.bottom;
  const largest = Object.values(reports).reduce((a, b) => Math.max(a, b), 0);
  const bottom = isWide ? 0 : Math.max(baseline, largest);
  const value = useMemo(() => ({ bottom, report }), [bottom, report]);
  return <NavInsetContext.Provider value={value}>{children}</NavInsetContext.Provider>;
}

/** How much room a floating bar takes at the bottom of the window; 0 where there is none. */
export function useNavInset(): number {
  return useContext(NavInsetContext)?.bottom ?? 0;
}

/** Reports a floating bar's height while `active` (and it has been measured). */
export function useReportNavInset(key: string, height: number, active: boolean): void {
  const report = useContext(NavInsetContext)?.report;
  useEffect(() => {
    if (!report || !active || height <= 0) return;
    return report(key, height);
  }, [report, key, height, active]);
}
