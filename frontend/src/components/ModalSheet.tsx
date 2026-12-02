import { useId, useRef, type ComponentRef, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ToastViewport } from '@/components/feedback/ToastViewport';
import { IconButton } from '@/components/IconButton';
import { Text } from '@/components/Text';
import { useWebDialog } from '@/components/webDialog';
import { colors, FORM_MAX_WIDTH, radii, shadows, spacing, useLayout } from '@/theme';

/** Widest the dialog gets on wide screens, in dp. */
export const MODAL_MAX_WIDTH = FORM_MAX_WIDTH;

type ModalSheetProps = {
  title: string;
  subtitle?: string;
  /** Close button, Escape and (when allowed) a press on the backdrop. */
  onClose: () => void;
  /** True while closing must be refused (a request is running): Close, Escape and backdrop do nothing. */
  closeDisabled?: boolean;
  /** Whether a press on the backdrop closes the dialog. Escape and the Close button always do. */
  dismissOnBackdrop?: boolean;
  /** Always visible below the scrolling body (e.g. the form's buttons). */
  footer?: ReactNode;
  /** Less space above and below the footer, for short dialogs. */
  compactFooter?: boolean;
  /** Less space between the title and the first field. */
  compactHeader?: boolean;
  children: ReactNode;
};

/**
 * A dialog over the current screen: a dark backdrop, and a card with a fixed header (title,
 * subtitle, Close), a scrolling body and a fixed footer. Wide screens get a centered card (at most
 * `MODAL_MAX_WIDTH`); phones get a sheet anchored to the bottom edge. It is rendered by a route
 * whose navigator keeps the previous screen visible (a transparent modal), so it only draws the
 * backdrop and the card.
 *
 * - The keyboard pushes the card up (KeyboardAvoidingView) and every edge respects the safe area,
 *   so the footer stays reachable. The body scrolls; popovers placed in it are not clipped.
 * - Accessibility: `role="dialog"` named by the title, `aria-modal`, and `accessibilityViewIsModal`
 *   for iOS. On the web focus moves in on open, Tab stays inside, Escape closes (unless locked)
 *   and focus returns to the opener (see `useWebDialog`).
 * - A press closes via the backdrop only when it starts and ends there: the backdrop is a sibling
 *   behind the card, so a drag that begins in the card never reaches it.
 */
export function ModalSheet({
  title,
  subtitle,
  onClose,
  closeDisabled = false,
  dismissOnBackdrop = true,
  footer,
  compactFooter = false,
  compactHeader = false,
  children,
}: ModalSheetProps) {
  const insets = useSafeAreaInsets();
  const { isWide, padding } = useLayout();
  const titleId = useId();
  const dialogRef = useRef<ComponentRef<typeof View>>(null);
  useWebDialog(dialogRef, { onEscape: onClose, locked: closeDisabled });

  const close = () => {
    if (!closeDisabled) onClose();
  };

  const margin = isWide ? spacing.xl : 0;
  const footerSpace = compactFooter ? spacing.sm : spacing.md;
  return (
    <View style={styles.overlay}>
      <Pressable
        testID="modal-backdrop"
        accessible={false}
        aria-hidden
        importantForAccessibility="no"
        onPress={dismissOnBackdrop ? close : undefined}
        style={styles.backdrop}
      />
      <KeyboardAvoidingView
        behavior="padding"
        pointerEvents="box-none"
        style={[
          styles.frame,
          isWide ? styles.frameCentered : styles.frameBottom,
          {
            paddingTop: Math.max(insets.top, spacing.md) + (isWide ? margin : spacing.xl),
            paddingBottom: isWide ? Math.max(insets.bottom, margin) : 0,
            paddingLeft: Math.max(insets.left, margin),
            paddingRight: Math.max(insets.right, margin),
          },
        ]}
      >
        <View
          ref={dialogRef}
          testID="modal-dialog"
          role="dialog"
          aria-modal
          aria-labelledby={titleId}
          accessibilityViewIsModal
          tabIndex={-1}
          style={[styles.card, isWide ? styles.cardWide : styles.cardSheet]}
        >
          <View
            style={[
              styles.header,
              { paddingHorizontal: padding },
              compactHeader && styles.headerCompact,
            ]}
          >
            <View style={styles.headerText}>
              <Text variant="title" id={titleId} accessibilityRole="header" aria-level={2}>
                {title}
              </Text>
              {subtitle ? <Text color="muted">{subtitle}</Text> : null}
            </View>
            <IconButton
              icon="close"
              iconSize={24}
              tone="neutral"
              label="Close"
              // Not disabled while a request runs: the focus may be on it.
              inactive={closeDisabled}
              onPress={close}
            />
          </View>

          <ScrollView
            style={styles.body}
            contentContainerStyle={[styles.bodyContent, { paddingHorizontal: padding }]}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>

          {footer ? (
            <View
              style={[
                styles.footer,
                {
                  paddingTop: footerSpace,
                  paddingHorizontal: padding,
                  paddingBottom: footerSpace + (isWide ? 0 : insets.bottom),
                },
              ]}
            >
              {footer}
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
      {/* A native modal screen covers the app-wide toast overlay: show the toasts in here while it
          is open (the web overlay is in the same page and already sits above this dialog). */}
      {Platform.OS === 'web' ? null : <ToastViewport placement="modal" />}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim, cursor: 'auto' },
  frame: { flex: 1, alignItems: 'center' },
  frameCentered: { justifyContent: 'center' },
  frameBottom: { justifyContent: 'flex-end' },
  card: {
    width: '100%',
    maxHeight: '100%',
    backgroundColor: colors.surface,
    overflow: 'hidden',
    ...shadows.lg,
  },
  cardWide: { maxWidth: MODAL_MAX_WIDTH, borderRadius: radii.lg },
  cardSheet: { borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  headerCompact: { paddingBottom: spacing.xs },
  headerText: { flex: 1, gap: spacing.xs, paddingTop: spacing.xs },
  // Shrinks (and scrolls) when the card is taller than the screen; never grows beyond its content.
  body: { flexGrow: 0, flexShrink: 1 },
  bodyContent: { paddingVertical: spacing.sm },
  footer: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
});
