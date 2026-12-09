import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
  type ComponentRef,
} from 'react';
import { Animated, Easing, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ToastViewport } from '@/components/feedback/ToastViewport';
import { IconButton } from '@/components/IconButton';
import { Text } from '@/components/Text';
import { useWebDialog } from '@/components/webDialog';

import { BODY_LAYER, toBody } from './toBody';
import { colors, duration, easing, radii, shadows, spacing, useMotion } from '@/theme';

const useNativeDriver = Platform.OS !== 'web';
const enterCurve = Easing.bezier(...easing.enter);
const exitCurve = Easing.bezier(...easing.exit);
/** Where the sheet waits, below the window, until it has been measured. */
const OFFSCREEN = 2000;
/** Lighter than the dialogs' scrim: the sheet is small and the page stays readable around it. */
const SCRIM = 'rgba(16, 34, 43, 0.4)';
/** The widest the sheet gets (a phone in landscape). */
const SHEET_MAX_WIDTH = 560;

type BottomSheetProps = {
  open: boolean;
  /** Close, Escape, the backdrop and Android Back. */
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** What takes the focus when it opens (web); by default its first control. */
  initialFocus?: RefObject<unknown>;
  testID?: string;
};

/**
 * A small modal sheet that rises from the bottom of a phone screen: a title, a Close button and a
 * few choices. The backdrop fades in (200 ms) while the sheet slides up (280 ms, the sheet token);
 * closing slides it down faster (200 ms) and then takes it off the screen. Nothing moves with
 * reduced motion.
 *
 * Accessibility: a `dialog` named by its title, modal (`aria-modal`, `accessibilityViewIsModal`).
 * Web: focus moves in, Tab stays inside, Escape closes, and focus goes back to the opener as
 * soon as it starts closing (`useWebDialog`). Native: a `Modal`, so Android Back closes it.
 * Dragging is not supported, so no drag handle is drawn; the Close button is always there.
 */
export function BottomSheet({
  open,
  onClose,
  title,
  children,
  initialFocus,
  testID,
}: BottomSheetProps) {
  const [mounted, setMounted] = useState(open);
  const motion = useMotion();
  const insets = useSafeAreaInsets();
  const titleId = useId();
  const dialogRef = useRef<ComponentRef<typeof View>>(null);
  const [height, setHeight] = useState(0);
  const [fade] = useState(() => new Animated.Value(0));
  const [offset] = useState(() => new Animated.Value(OFFSCREEN));
  // Opening: on the screen, and measured afresh. Closing with nothing to animate (reduced motion,
  // never measured): off the screen at once.
  if (open && !mounted) {
    setMounted(true);
    setHeight(0);
  }
  if (!open && mounted && (motion.reduced || height === 0)) setMounted(false);

  useWebDialog(dialogRef, {
    onEscape: onClose,
    locked: false,
    initialFocus,
    // Off the keyboard stack (and focus handed back) from the moment it starts closing.
    enabled: open && mounted,
  });

  useEffect(() => {
    if (!mounted) return;
    if (open) {
      // Below the window until measured; then it rises (or is simply there, with reduced motion).
      if (height === 0) {
        fade.setValue(0);
        offset.setValue(OFFSCREEN);
        return;
      }
      if (motion.reduced) {
        fade.setValue(1);
        offset.setValue(0);
        return;
      }
      const enter = Animated.parallel([
        Animated.timing(fade, {
          toValue: 1,
          duration: duration.normal,
          easing: enterCurve,
          useNativeDriver,
        }),
        Animated.timing(offset, {
          toValue: 0,
          duration: duration.sheet,
          easing: enterCurve,
          useNativeDriver,
        }),
      ]);
      enter.start();
      return () => enter.stop();
    }
    if (motion.reduced || height === 0) return;
    const exit = Animated.parallel([
      Animated.timing(fade, {
        toValue: 0,
        duration: duration.normal,
        easing: exitCurve,
        useNativeDriver,
      }),
      Animated.timing(offset, {
        toValue: height,
        duration: duration.normal,
        easing: exitCurve,
        useNativeDriver,
      }),
    ]);
    exit.start(({ finished }) => {
      if (finished) setMounted(false);
    });
    return () => exit.stop();
  }, [open, mounted, height, motion, fade, offset]);

  if (!mounted) return null;

  const layer = (
    <View
      style={[styles.layer, BODY_LAYER]}
      pointerEvents={open ? 'box-none' : 'none'}
      testID={testID ? `${testID}-layer` : undefined}
    >
      <Animated.View style={[styles.backdrop, { opacity: fade }]}>
        <Pressable
          testID={testID ? `${testID}-backdrop` : undefined}
          accessible={false}
          aria-hidden
          importantForAccessibility="no"
          onPress={onClose}
          style={styles.fill}
        />
      </Animated.View>
      <Animated.View
        pointerEvents="box-none"
        style={[styles.frame, { transform: [{ translateY: offset }] }]}
      >
        <View
          ref={dialogRef}
          testID={testID}
          role="dialog"
          aria-modal={open}
          aria-labelledby={titleId}
          accessibilityViewIsModal={open}
          aria-hidden={open ? undefined : true}
          tabIndex={-1}
          onLayout={(event) => {
            const measured = Math.ceil(event.nativeEvent.layout.height);
            if (measured > 0 && measured !== height) setHeight(measured);
          }}
          style={[
            styles.sheet,
            shadows.lg,
            {
              paddingBottom: Math.max(insets.bottom, spacing.lg),
              paddingLeft: spacing.sm + insets.left,
              paddingRight: spacing.sm + insets.right,
            },
          ]}
        >
          <View style={styles.header}>
            <Text
              variant="heading"
              id={titleId}
              accessibilityRole="header"
              aria-level={2}
              style={styles.title}
            >
              {title}
            </Text>
            <IconButton icon="close" label="Close" tone="neutral" onPress={onClose} />
          </View>
          {children}
        </View>
      </Animated.View>
    </View>
  );

  // Web: in `body`, above the page, the navigation and the offline notice.
  if (Platform.OS === 'web') return toBody(layer);
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={onClose}>
      {layer}
      {/* A native modal is a window above the app's own toasts: a toast while the sheet is open
          (one from elsewhere in the app) is shown here instead, above the sheet. */}
      <ToastViewport placement="modal" />
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Web: in `body`, above everything in the app's root while it is open (nothing in the sheet
  // opens a toast or an alert). Native: a `Modal`, with its own toast viewport.
  layer: { ...StyleSheet.absoluteFill, zIndex: 8_500, elevation: 8_500 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: SCRIM },
  fill: { flex: 1, cursor: 'auto' },
  frame: { ...StyleSheet.absoluteFill, justifyContent: 'flex-end', alignItems: 'center' },
  sheet: {
    width: '100%',
    maxWidth: SHEET_MAX_WIDTH,
    paddingTop: spacing.sm,
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: spacing.md,
  },
  title: { flex: 1 },
});
