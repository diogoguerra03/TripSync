import type { ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/Text';
import { colors, spacing, useLayout } from '@/theme';

import { AuthHeroHeader, AuthHeroPanel } from './AuthHero';
import { useKeyboardVisible } from './useKeyboardVisible';

const FORM_MAX_WIDTH = 440;
const SHEET_RADIUS = 28;
/** Below this window height the tagline is dropped and the header stays slim. */
const SMALL_HEIGHT = 700;

type AuthLayoutProps = {
  title: string;
  subtitle?: string;
  /** Optional element shown above the title (for example a status icon). */
  badge?: ReactNode;
  children: ReactNode;
  /** Secondary navigation under the form (e.g. link to the other auth screen). */
  footer?: ReactNode;
};

/**
 * Page frame for the signed-out screens. Wide: photo panel beside a plain form column. Phones: a
 * compact photo header with the form in a rounded sheet overlapping it. Both scroll and are
 * keyboard aware.
 */
export function AuthLayout({ title, subtitle, badge, children, footer }: AuthLayoutProps) {
  const { isWide, isReady, windowHeight } = useLayout();
  const insets = useSafeAreaInsets();
  // Height-derived values come from useLayout (fixed fallback until ready) so the static HTML and
  // the first client render match; the keyboard is only ever open after mount.
  const keyboardVisible = useKeyboardVisible() && isReady;

  const form = (
    <View role="main" style={styles.column}>
      {badge}
      <View style={styles.header}>
        <Text variant={isWide ? 'display' : 'title'} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text color="muted" style={styles.subtitle}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <View style={styles.body}>{children}</View>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );

  if (isWide) {
    return (
      <View style={[styles.wideRoot, { paddingRight: insets.right }]}>
        <AuthHeroPanel height={windowHeight} insetTop={insets.top} insetLeft={insets.left} />
        <KeyboardAvoidingView behavior="padding" style={styles.formPane}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[
              styles.wideContent,
              {
                paddingTop: Math.max(insets.top, spacing.xl),
                paddingBottom: Math.max(insets.bottom, spacing.xl),
              },
            ]}
          >
            {form}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    );
  }

  const small = windowHeight < SMALL_HEIGHT;
  const compact = keyboardVisible || small;
  const headerHeight = keyboardVisible
    ? insets.top + 64
    : Math.max(Math.round(windowHeight * (small ? 0.28 : 0.31)), insets.top + 64);

  return (
    <KeyboardAvoidingView style={styles.root} behavior="padding">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.mobileContent}
        showsVerticalScrollIndicator={false}
      >
        <AuthHeroHeader height={headerHeight} topInset={insets.top} showTagline={!compact} />
        <View
          style={[
            styles.sheet,
            {
              paddingBottom: Math.max(insets.bottom, spacing.lg) + spacing.lg,
              paddingLeft: Math.max(insets.left, spacing.xl),
              paddingRight: Math.max(insets.right, spacing.xl),
            },
          ]}
        >
          {form}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  mobileContent: { flexGrow: 1 },
  sheet: {
    flexGrow: 1,
    alignItems: 'center',
    marginTop: -SHEET_RADIUS,
    paddingTop: spacing.xl + spacing.xs,
    borderTopLeftRadius: SHEET_RADIUS,
    borderTopRightRadius: SHEET_RADIUS,
    backgroundColor: colors.background,
  },

  wideRoot: { flex: 1, flexDirection: 'row', backgroundColor: colors.background },
  formPane: { flex: 45 },
  wideContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xxl,
  },

  column: { width: '100%', maxWidth: FORM_MAX_WIDTH, gap: spacing.xl },
  header: { gap: spacing.sm },
  subtitle: { fontSize: 17, lineHeight: 26 },
  body: { gap: spacing.lg },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
});
