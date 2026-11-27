import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/Text';
import {
  colors,
  COMPACT_MAX_WIDTH,
  FORM_MAX_WIDTH,
  MAX_CONTENT_WIDTH,
  spacing,
  useLayout,
} from '@/theme';

type ScreenProps = {
  /** Optional element above the header (e.g. a breadcrumb). */
  eyebrow?: ReactNode;
  title: string;
  subtitle?: string;
  /** Optional element aligned to the right of the title (e.g. a button). */
  action?: ReactNode;
  children: ReactNode;
  /** Narrows the column, header included, for a page that is a form. */
  width?: 'form' | 'compact';
};

/** Scrollable page with a header and a centered, max-width content column. */
export function Screen({ eyebrow, title, subtitle, action, children, width }: ScreenProps) {
  const insets = useSafeAreaInsets();
  const { isWide, padding } = useLayout();

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={[
        styles.content,
        {
          // The sidebar (wide) already covers the left inset.
          paddingLeft: padding + (isWide ? 0 : insets.left),
          paddingRight: padding + insets.right,
          paddingTop: Math.max(insets.top, spacing.lg) + spacing.sm,
          // On mobile the bottom tab bar already handles the bottom inset.
          paddingBottom: isWide ? spacing.xxl + insets.bottom : spacing.xl,
        },
      ]}
    >
      <View role="main" style={[styles.column, width && styles[width]]}>
        {eyebrow}
        <View style={styles.header}>
          <View style={styles.headerText}>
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

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { alignItems: 'center' },
  column: { width: '100%', maxWidth: MAX_CONTENT_WIDTH, gap: spacing.xl },
  form: { maxWidth: FORM_MAX_WIDTH },
  compact: { maxWidth: COMPACT_MAX_WIDTH },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  headerText: { flex: 1, gap: spacing.xs },
});
