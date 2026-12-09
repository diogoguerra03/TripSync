import { useEffect, useId, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { useWebDialog } from '@/components/webDialog';
import { colors, COMPACT_MAX_WIDTH, duration, radii, shadows, spacing, useLayout } from '@/theme';

import type { DialogEntry } from './alertState';
import { initialFocusOf } from './alertTypes';
import { useReducedMotion } from './useReducedMotion';
import { variantStyles } from './variants';

/** Fade in, and the exit (a fade and a small shrink): short enough never to be in the way. */
const FADE_MS = duration.fast;
const EXIT_MS = duration.fast;
const EXIT_SCALE = 0.96;
const useNativeDriver = Platform.OS !== 'web';

type AlertDialogProps = {
  entry: DialogEntry;
  /** The topmost dialog: the only one that reacts to the keyboard, the backdrop and Back. */
  active: boolean;
  /** Closes the dialog with this answer (true: confirmed). */
  onSettle: (key: number, confirmed: boolean) => void;
  /** The exit animation of an answered dialog is over: take it off the screen. */
  onGone: (key: number) => void;
};

/**
 * One alert or confirmation: a dimmed backdrop and a centered card with a variant icon, title,
 * optional description and one or two buttons.
 *
 * Accessibility: `alertdialog` named by the title and described by the description, `aria-modal`
 * (`accessibilityViewIsModal` on iOS), focus starts on the safe button (see `initialFocusOf`),
 * Tab stays inside and focus returns to the opener on close (web: `useWebDialog`), and native
 * screen readers get the text announced. A dialog under another one is inert and hidden from
 * assistive technology until it is the top one again.
 */
export function AlertDialog({ entry, active, onSettle, onGone }: AlertDialogProps) {
  const { key, kind, options, closing } = entry;
  const { variant, title, description } = options;
  const look = variantStyles[variant];
  const isConfirm = kind === 'confirm';
  const dismissible = options.dismissible ?? true;
  const confirmLabel = options.confirmLabel ?? (isConfirm ? 'Confirm' : 'OK');
  const cancelLabel = options.cancelLabel ?? 'Cancel';
  const focusOn = initialFocusOf(kind, options);

  const insets = useSafeAreaInsets();
  const { isWide } = useLayout();
  const reducedMotion = useReducedMotion();
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<ComponentRef<typeof View>>(null);
  const confirmRef = useRef<ComponentRef<typeof View>>(null);
  const cancelRef = useRef<ComponentRef<typeof View>>(null);
  // A message too tall for the window scrolls, and then takes a tab stop so that a keyboard can
  // scroll it.
  const [room, setRoom] = useState(0);
  const [needed, setNeeded] = useState(0);
  const overflows = needed > room + 1;

  const dismiss = () => {
    if (active && dismissible) onSettle(key, false);
  };

  useWebDialog(dialogRef, {
    onEscape: dismiss,
    locked: false,
    initialFocus: focusOn === 'cancel' && isConfirm ? cancelRef : confirmRef,
    restoreTo: entry.opener,
    // An answered dialog that is only fading out is off the keyboard stack, and has handed focus
    // back, from the moment it was answered.
    enabled: !closing,
  });

  // A dialog below another one cannot be reached by keyboard, pointer or screen reader.
  useEffect(() => {
    const element = dialogRef.current as unknown as HTMLElement | null;
    if (Platform.OS !== 'web' || !element?.setAttribute) return;
    if (active) element.removeAttribute('inert');
    else element.setAttribute('inert', '');
  }, [active]);

  // Native screen readers: read the dialog out when it appears.
  useEffect(() => {
    if (Platform.OS === 'web' || !active) return;
    AccessibilityInfo.announceForAccessibility(description ? `${title}. ${description}` : title);
  }, [active, title, description]);

  // A short fade in; none when motion is reduced.
  const [opacity] = useState(() => new Animated.Value(reducedMotion ? 1 : 0));
  useEffect(() => {
    if (reducedMotion) {
      opacity.setValue(1);
      return;
    }
    const fade = Animated.timing(opacity, { toValue: 1, duration: FADE_MS, useNativeDriver });
    fade.start();
    return () => fade.stop();
  }, [opacity, reducedMotion]);

  // The exit: the answer is already given (and the promise settled); what is left is a picture.
  // It is inert and hidden from assistive technology (it is not `active`), takes no touches, and is
  // taken off the screen when the animation ends, or at once when motion is reduced.
  const [scale] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (!closing) return;
    if (reducedMotion) {
      onGone(key);
      return;
    }
    const exit = Animated.parallel([
      Animated.timing(opacity, { toValue: 0, duration: EXIT_MS, useNativeDriver }),
      Animated.timing(scale, { toValue: EXIT_SCALE, duration: EXIT_MS, useNativeDriver }),
    ]);
    exit.start();
    const done = setTimeout(() => onGone(key), EXIT_MS);
    return () => {
      exit.stop();
      clearTimeout(done);
    };
  }, [closing, reducedMotion, key, onGone, opacity, scale]);

  if (closing && reducedMotion) return null;

  return (
    <Animated.View
      testID="alert-layer"
      style={[styles.layer, { opacity }]}
      pointerEvents={active ? 'auto' : 'none'}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
    >
      <Pressable
        testID="alert-backdrop"
        accessible={false}
        aria-hidden
        importantForAccessibility="no"
        onPress={dismiss}
        style={styles.backdrop}
      />
      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.frame,
          { transform: [{ scale }] },
          {
            paddingTop: Math.max(insets.top, spacing.lg),
            paddingBottom: Math.max(insets.bottom, spacing.lg),
            paddingLeft: Math.max(insets.left, spacing.lg),
            paddingRight: Math.max(insets.right, spacing.lg),
          },
        ]}
      >
        <View
          ref={dialogRef}
          testID="alert-dialog"
          role="alertdialog"
          aria-modal={active}
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          accessibilityViewIsModal={active}
          tabIndex={-1}
          style={[styles.card, shadows.lg]}
        >
          {/* Only the message scrolls: the answers below it are always on screen. */}
          <ScrollView
            testID="alert-body"
            style={styles.body}
            contentContainerStyle={styles.bodyContent}
            tabIndex={overflows ? 0 : undefined}
            onLayout={(e) => setRoom(e.nativeEvent.layout.height)}
            onContentSizeChange={(_, height) => setNeeded(height)}
          >
            <View style={[styles.circle, { backgroundColor: look.tint }]}>
              <Icon name={look.icon} size={32} color={look.color} />
            </View>
            <View style={styles.text}>
              <Text
                variant="heading"
                id={titleId}
                accessibilityRole="header"
                aria-level={2}
                style={styles.center}
              >
                {title}
              </Text>
              {description ? (
                <Text color="muted" id={descriptionId} style={styles.center}>
                  {description}
                </Text>
              ) : null}
            </View>
          </ScrollView>
          {/* On phones the answer sits on top, as the thumb expects it. */}
          <View style={[styles.actions, isWide ? styles.actionsWide : styles.actionsNarrow]}>
            {isConfirm ? (
              <View style={isWide ? styles.actionWide : undefined}>
                <Button
                  ref={cancelRef}
                  label={cancelLabel}
                  variant="secondary"
                  onPress={() => onSettle(key, false)}
                />
              </View>
            ) : null}
            <View style={isWide ? styles.actionWide : undefined}>
              <Button
                ref={confirmRef}
                label={confirmLabel}
                tone={variant === 'danger' ? 'danger' : 'default'}
                onPress={() => onSettle(key, true)}
              />
            </View>
          </View>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  layer: { ...StyleSheet.absoluteFill },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim, cursor: 'auto' },
  frame: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: {
    width: '100%',
    maxWidth: COMPACT_MAX_WIDTH,
    maxHeight: '100%',
    alignItems: 'center',
    gap: spacing.lg,
    padding: spacing.xl,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
  },
  // As tall as the message, and no taller than what the answers leave.
  body: { alignSelf: 'stretch', flexGrow: 0, flexShrink: 1 },
  bodyContent: { alignItems: 'center', gap: spacing.lg },
  circle: {
    width: 64,
    height: 64,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { alignSelf: 'stretch', gap: spacing.sm },
  center: { textAlign: 'center' },
  actions: { alignSelf: 'stretch', flexShrink: 0, gap: spacing.md },
  actionsWide: { flexDirection: 'row', justifyContent: 'center' },
  actionsNarrow: { flexDirection: 'column-reverse' },
  actionWide: { minWidth: 140 },
});
