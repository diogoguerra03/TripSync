import { useIsFocused } from 'expo-router';
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
  type ComponentRef,
} from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/Icon';
import { BottomSheet } from '@/components/navigation/BottomSheet';
import { FloatingNav, type FloatingNavItem } from '@/components/navigation/FloatingNav';
import { useReportNavInset } from '@/components/navigation/navInset';
import { useKeyboardVisible } from '@/components/navigation/useKeyboardVisible';
import { useTabBarLocked } from '@/components/tabBarLock';
import { Text } from '@/components/Text';
import { colors, radii, spacing, useLayout } from '@/theme';

import { SECTIONS, type Section } from './sections';
import { BAR_SECTIONS, TRIP_NAV_MAX_WIDTH, tripNavLayout } from './tripNavLayout';

type IconName = ComponentProps<typeof Icon>['name'];

export const SECTION_ICONS: Record<Section, IconName> = {
  overview: 'home-outline',
  itinerary: 'map-outline',
  bookings: 'ticket-outline',
  expenses: 'wallet-outline',
  checklists: 'checkbox-outline',
  members: 'people-outline',
};

const labelOf = (section: Section) => SECTIONS.find((s) => s.value === section)?.label ?? section;

type TripNavProps = {
  section: Section;
  onSection: (section: Section) => void;
  /** The page behind: made inert (web) while the More sheet is open. */
  pageRef: RefObject<ComponentRef<typeof View> | null>;
  /**
   * Not shown for now, though kept mounted: the itinerary's map has the screen (its List switch at
   * the top is the way back). Its room is left to the page.
   */
  concealed?: boolean;
};

/**
 * A trip's navigation on phones, in place of the main bar: a floating bar with Overview, Itinerary,
 * Bookings, Expenses and More, and the More sheet with Checklists and Members. Labels are always
 * shown; when they would not fit (large text, a zoomed page) sections move into More rather than
 * being cut (`tripNavLayout`). More is drawn as selected (and says which section) while one of its
 * sections is shown. The way back to My Trips is the arrow in the page's header.
 *
 * Choosing a section changes the page's address in place, as the tabs of wide screens do.
 */
export function TripNav({ section, onSection, pageRef, concealed = false }: TripNavProps) {
  const { isWide, isReady } = useLayout();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const locked = useTabBarLocked();
  const typing = useKeyboardVisible();
  const [open, setOpen] = useState(false);
  const [height, setHeight] = useState(0);
  const [labelWidth, setLabelWidth] = useState(0);
  const moreRef = useRef<ComponentRef<typeof View>>(null);
  // Focus goes to the section shown, if it is in the sheet, else to the first one.
  const focusRef = useRef<ComponentRef<typeof View>>(null);

  useReportNavInset('trip', height, focused && !isWide);

  // The sheet belongs to this page as it is shown on a phone: it closes when the page is left, the
  // window becomes wide or a dialog locks the navigation.
  if (open && (!focused || isWide || locked || concealed)) setOpen(false);

  // Web: while the sheet is open, the page and the trip's bar behind it cannot be reached at all
  // (the sheet itself is in the body, outside both). The shell's offline notice is not made inert:
  // the sheet's focus trap and `aria-modal` keep it out of the keyboard's way.
  useEffect(() => {
    const page = pageRef.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !open || !page?.setAttribute) return;
    const bar = page.parentElement?.querySelector<HTMLElement>('[data-testid="trip-floating-nav"]');
    const behind = [page, ...(bar ? [bar] : [])];
    behind.forEach((element) => element.setAttribute('inert', ''));
    return () => behind.forEach((element) => element.removeAttribute('inert'));
  }, [open, pageRef]);

  // Before the window is known (static export, hydration) every section is assumed to fit.
  const layout = tripNavLayout(
    isReady ? width - insets.left - insets.right : 0,
    isReady ? labelWidth : 0,
  );
  const inMore = layout.more.includes(section);
  const choose = (next: Section) => {
    setOpen(false);
    onSection(next);
  };

  const items: FloatingNavItem[] = [
    ...layout.bar.map((value) => ({
      key: value,
      label: labelOf(value),
      icon: SECTION_ICONS[value],
      onPress: () => onSection(value),
      selected: value === section,
      current: value === section,
    })),
    {
      key: 'more',
      label: 'More',
      icon: 'ellipsis-horizontal' as const,
      onPress: () => setOpen(true),
      selected: inMore,
      current: inMore,
      accessibilityLabel: inMore ? `More, ${labelOf(section)}` : 'More',
      accessibilityHint: `Shows ${layout.more.map(labelOf).join(', ')}`,
      expanded: open,
      ref: moreRef,
    },
  ];

  return (
    <>
      {/* The bar's labels as they are drawn, out of sight: how wide the widest one is decides how
          many sections fit in the bar (the font, its scale and the zoom are all in it). Checklists
          and Members are always in More and do not count. */}
      <View
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={styles.measure}
        testID="trip-nav-measure"
        onLayout={(event) => setLabelWidth(Math.ceil(event.nativeEvent.layout.width))}
      >
        {[...BAR_SECTIONS.map(labelOf), 'More'].map((label) => (
          <Text key={label} variant="caption" numberOfLines={1} style={styles.measureText}>
            {label}
          </Text>
        ))}
      </View>
      <FloatingNav
        label="Trip sections"
        items={items}
        disabled={locked}
        hidden={typing}
        concealed={concealed}
        maxWidth={TRIP_NAV_MAX_WIDTH}
        onHeight={setHeight}
        testID="trip-floating-nav"
      />
      <BottomSheet
        open={open}
        onClose={() => setOpen(false)}
        title="More"
        initialFocus={focusRef}
        testID="trip-more-sheet"
      >
        <View role="list" style={styles.list}>
          {layout.more.map((value, index) => (
            <MoreItem
              key={value}
              value={value}
              current={value === section}
              onPress={() => choose(value)}
              ref={(inMore ? value === section : index === 0) ? focusRef : undefined}
            />
          ))}
        </View>
      </BottomSheet>
    </>
  );
}

function MoreItem({
  value,
  current,
  onPress,
  ref,
}: {
  value: Section;
  current: boolean;
  onPress: () => void;
  ref?: RefObject<ComponentRef<typeof View> | null>;
}) {
  const color = current ? colors.onPrimarySoft : colors.text;
  return (
    <View role="listitem">
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={labelOf(value)}
        aria-current={current ? 'page' : undefined}
        accessibilityState={{ selected: current }}
        onPress={onPress}
        android_ripple={{ color: colors.primarySoft }}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.item,
          (pressed || hovered) && !current && styles.itemHover,
          current && styles.itemCurrent,
        ]}
      >
        <Icon
          name={SECTION_ICONS[value]}
          size={22}
          color={current ? colors.onPrimarySoft : colors.primary}
        />
        <Text variant="label" style={[styles.itemLabel, { color }]}>
          {labelOf(value)}
        </Text>
        {current ? <Icon name="checkmark" size={20} color={colors.onPrimarySoft} /> : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  measure: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    opacity: 0,
    alignItems: 'flex-start',
  },
  measureText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  list: { gap: spacing.xs, paddingBottom: spacing.xs },
  item: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  itemHover: { backgroundColor: colors.surfaceMuted },
  itemCurrent: { backgroundColor: colors.primarySoft },
  itemLabel: { flex: 1, fontSize: 16, lineHeight: 22 },
});
