import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  Platform,
  Pressable,
  Text as RNText,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useNavInset } from '@/components/navigation/navInset';
import { PageScrollContext, type PageScroll } from '@/components/pageScroll';
import { usePullToRefresh } from '@/components/pullToRefresh/usePullToRefresh';
import { Text } from '@/components/Text';
import {
  colors,
  COMPACT_MAX_WIDTH,
  FORM_MAX_WIDTH,
  MAX_CONTENT_WIDTH,
  MIN_TOUCH,
  radii,
  spacing,
  typography,
  useLayout,
  WORKSPACE_MAX_WIDTH,
} from '@/theme';

type ScreenProps = {
  /** Optional element before the title, on its row (e.g. a way back). */
  leading?: ReactNode;
  title: string;
  subtitle?: string;
  /** Optional element aligned to the right of the title (e.g. a button). */
  action?: ReactNode;
  children: ReactNode;
  /**
   * The column's width, header included: narrowed for a page that is a form, widened for one that
   * is a working view.
   */
  width?: 'form' | 'compact' | 'workspace';
  /** Less room above and between the parts, for a page whose content should start high up. */
  dense?: boolean;
  /**
   * Web: keeps the room of the scrollbar even without one, for a page that switches between short
   * and long content in place: nothing on it moves sideways.
   */
  stableScrollbar?: boolean;
  /**
   * Phones: the header is one row of a control's height, the title on one line (a tap shows all of
   * it) with the subtitle under it in small type. Wide screens keep the full header.
   */
  compactHeader?: boolean;
  /**
   * Pull down from the top of the page to read its data again (phones; native uses the platform's
   * own control). Resolves when the data layer is done. Leave it out where there is nothing to
   * refresh: the page then has no pull at all.
   */
  onRefresh?: () => Promise<unknown>;
};

/** Scrollable page with a header and a centered, max-width content column. */
export function Screen({
  leading,
  title,
  subtitle,
  action,
  children,
  width,
  dense = false,
  stableScrollbar = false,
  compactHeader = false,
  onRefresh,
}: ScreenProps) {
  const insets = useSafeAreaInsets();
  const { isWide, padding } = useLayout();
  // Room for the floating navigation bar of phones, so the end of the page can always be
  // scrolled above it (0 where there is no such bar).
  const navInset = useNavInset();
  const compact = compactHeader && !isWide;
  // Read by a drag that scrolls the page when it nears an edge (see `pageScroll`).
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrolled = useRef(0);
  // A phone's pull from the top. A wide web screen never pulls (it keeps its Refresh button).
  const pull = usePullToRefresh({
    onRefresh,
    enabled: Platform.OS !== 'web' || !isWide,
    scroller,
  });
  // The furthest the page can scroll, once its size is known: a drag held at the bottom edge must
  // not count scrolling that did not happen.
  const sizes = useRef({ content: 0, view: 0 });
  const pageScroll = useMemo<PageScroll>(
    () => ({
      offset: () => scrolled.current,
      scrollBy: (dy) => {
        const { content, view } = sizes.current;
        const furthest = content > 0 && view > 0 ? Math.max(0, content - view) : Infinity;
        const to = Math.min(furthest, Math.max(0, scrolled.current + dy));
        scrolled.current = to;
        scroller.current?.scrollTo({ y: to, animated: false });
      },
    }),
    [],
  );

  return (
    <PageScrollContext value={pageScroll}>
      <ScrollView
        ref={scroller}
        refreshControl={pull.refreshControl}
        scrollEventThrottle={16}
        onLayout={(event) => {
          sizes.current.view = event.nativeEvent.layout.height;
        }}
        onContentSizeChange={(_width, height) => {
          sizes.current.content = height;
          // A page that has become shorter cannot be scrolled further than its end.
          const { view } = sizes.current;
          if (view > 0) scrolled.current = Math.min(scrolled.current, Math.max(0, height - view));
        }}
        onScroll={(event) => {
          scrolled.current = event.nativeEvent.contentOffset.y;
        }}
        style={[styles.root, stableScrollbar && stableGutter]}
        contentContainerStyle={[
          styles.content,
          {
            paddingLeft: padding + insets.left,
            paddingRight: padding + insets.right,
            paddingTop: dense
              ? Math.max(insets.top + spacing.xs, spacing.sm)
              : Math.max(insets.top, spacing.lg) + spacing.sm,
            // On phones a floating bar may cover the bottom of the window: its room is kept free.
            paddingBottom: isWide
              ? spacing.xxl + insets.bottom
              : spacing.xl + Math.max(navInset, insets.bottom),
          },
        ]}
      >
        <View role="main" style={[styles.column, dense && styles.dense, width && styles[width]]}>
          {compact ? (
            <View style={styles.compactHeader}>
              {leading}
              <CompactTitle title={title} subtitle={subtitle} />
              {action}
            </View>
          ) : (
            <View style={[styles.header, dense && styles.headerDense]}>
              {leading}
              <View style={[styles.headerText, dense && styles.headerTextDense]}>
                <Text variant="title" accessibilityRole="header">
                  {title}
                </Text>
                {subtitle ? (
                  <Text variant="body" color="muted">
                    {subtitle}
                  </Text>
                ) : null}
              </View>
              {action}
            </View>
          )}
          {children}
        </View>
      </ScrollView>
      {pull.overlay}
    </PageScrollContext>
  );
}

/**
 * The title of a compact header: one line, ending in an ellipsis when it is longer, and the subtitle
 * under it. A tap (or a click) on it shows the whole title and subtitle, and another one folds them
 * again. The complete title is always the heading's text, so assistive technology reads all of it.
 *
 * Web: while something is actually cut off (or unfolded), the heading holds a disclosure button
 * (`aria-expanded`), the whole title block, so it is at least 44 px high and is reached with Tab and
 * worked with Enter or Space; it draws the app's focus ring. When nothing is cut off there is no
 * button, so no tab stop that would do nothing. Native: the heading stays a plain header (a button
 * inside it would hide its header role from VoiceOver and TalkBack) and a tap unfolds it as before.
 */
function CompactTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const titleRef = useRef<ComponentRef<typeof RNText>>(null);
  const subtitleRef = useRef<ComponentRef<typeof RNText>>(null);
  const subtitleId = useId();
  const toggle = () => setOpen((value) => !value);

  // Web only: whether a line is cut off now (measured while folded; unfolded, nothing is).
  const measure = useCallback(() => {
    if (Platform.OS !== 'web' || open) return;
    const isCut = (node: unknown) => {
      const element = node as HTMLElement | null;
      return !!element && element.scrollWidth > element.clientWidth + 1;
    };
    setCut(isCut(titleRef.current) || isCut(subtitleRef.current));
  }, [open]);
  // A new title or subtitle, or folding again, without a change of size.
  useEffect(measure, [measure, title, subtitle]);

  const offer = Platform.OS === 'web' && (cut || open);
  const lines = open ? undefined : 1;
  const titleText = (
    <Text ref={titleRef} variant="heading" numberOfLines={lines} style={styles.compactTitle}>
      {title}
    </Text>
  );
  const subtitleText = subtitle ? (
    <Text ref={subtitleRef} id={subtitleId} variant="caption" color="muted" numberOfLines={lines}>
      {subtitle}
    </Text>
  ) : null;

  if (offer) {
    return (
      <View
        accessibilityRole="header"
        style={styles.compactText}
        onLayout={measure}
        testID="screen-compact-title"
      >
        <Pressable
          role="button"
          aria-label={title}
          aria-expanded={open}
          aria-describedby={subtitle ? subtitleId : undefined}
          onPress={toggle}
          style={styles.compactButton}
        >
          {titleText}
          {subtitleText}
        </Pressable>
      </View>
    );
  }
  return (
    <Pressable
      accessible={false}
      focusable={false}
      tabIndex={-1}
      onPress={toggle}
      onLayout={measure}
      style={styles.compactText}
      testID="screen-compact-title"
    >
      <Text
        ref={titleRef}
        variant="heading"
        accessibilityRole="header"
        numberOfLines={lines}
        style={styles.compactTitle}
      >
        {title}
      </Text>
      {subtitleText}
    </Pressable>
  );
}

/** A CSS property that React Native does not know: ignored on native. */
const stableGutter = { scrollbarGutter: 'stable' } as unknown as ViewStyle;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { alignItems: 'center' },
  column: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, gap: spacing.xl },
  form: { maxWidth: FORM_MAX_WIDTH },
  compact: { maxWidth: COMPACT_MAX_WIDTH },
  workspace: { maxWidth: WORKSPACE_MAX_WIDTH },
  // The usual column, centred inside a wider one.
  dense: { gap: spacing.md },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerText: { flex: 1, minWidth: 0, gap: spacing.xs },
  // One row of a control's height: the controls at its ends keep their 44 px targets, and their
  // icons (not their targets) line up with the edges of the content.
  compactHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH,
    gap: spacing.xs,
    marginHorizontal: -spacing.sm,
  },
  compactText: { flex: 1, minWidth: 0, justifyContent: 'center', cursor: 'auto' },
  compactTitle: { lineHeight: 22 },
  // The whole title block is the button: at least a touch target high, and the ring drawn around
  // the text, not the row.
  compactButton: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    borderRadius: radii.md,
    paddingHorizontal: spacing.xs,
    marginHorizontal: -spacing.xs,
  },
  // The controls beside a dense header stay with the title's first line, however long it is, and
  // their icons (not their touch targets) line up with the edges of the content.
  headerDense: { alignItems: 'flex-start', gap: spacing.xs, marginHorizontal: -spacing.sm },
  // Centres a line of the title on a control of the minimum touch size.
  headerTextDense: { paddingTop: (MIN_TOUCH - typography.title.lineHeight!) / 2 },
});
