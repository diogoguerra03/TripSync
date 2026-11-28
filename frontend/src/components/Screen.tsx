import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/Text';
import {
  colors,
  COMPACT_MAX_WIDTH,
  FORM_MAX_WIDTH,
  MAX_CONTENT_WIDTH,
  MIN_TOUCH,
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
}: ScreenProps) {
  const insets = useSafeAreaInsets();
  const { isWide, padding } = useLayout();

  return (
    <ScrollView
      style={[styles.root, stableScrollbar && stableGutter]}
      contentContainerStyle={[
        styles.content,
        {
          // The sidebar (wide) already covers the left inset.
          paddingLeft: padding + (isWide ? 0 : insets.left),
          paddingRight: padding + insets.right,
          paddingTop: dense
            ? Math.max(insets.top + spacing.xs, spacing.sm)
            : Math.max(insets.top, spacing.lg) + spacing.sm,
          // On mobile the bottom tab bar already handles the bottom inset.
          paddingBottom: isWide ? spacing.xxl + insets.bottom : spacing.xl,
        },
      ]}
    >
      <View role="main" style={[styles.column, dense && styles.dense, width && styles[width]]}>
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
        {children}
      </View>
    </ScrollView>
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
  dense: { gap: spacing.md },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerText: { flex: 1, minWidth: 0, gap: spacing.xs },
  // The controls beside a dense header stay with the title's first line, however long it is, and
  // their icons (not their touch targets) line up with the edges of the content.
  headerDense: { alignItems: 'flex-start', gap: spacing.xs, marginHorizontal: -spacing.sm },
  // Centres a line of the title on a control of the minimum touch size.
  headerTextDense: { paddingTop: (MIN_TOUCH - typography.title.lineHeight!) / 2 },
});
