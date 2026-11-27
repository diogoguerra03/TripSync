import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { spacing, useLayout } from '@/theme';

type FormActionsProps = {
  /** The dominant action's button. */
  primary: ReactNode;
  /** The way out. */
  cancel: ReactNode;
  /** One above the other, for narrow containers. */
  stacked?: boolean;
};

/**
 * The two buttons that end a form, in the order the app uses: side by side, Cancel then the primary
 * action (equal halves on a phone, right-aligned on a wide screen); stacked, the primary action on
 * top. Presentation only: what the buttons do, and when they are off, is the form's business.
 */
export function FormActions({ primary, cancel, stacked = false }: FormActionsProps) {
  const { isWide } = useLayout();
  const cell = stacked ? undefined : isWide ? styles.cellWide : styles.cell;
  const cells = [
    <View key="cancel" style={cell}>
      {cancel}
    </View>,
    <View key="primary" style={cell}>
      {primary}
    </View>,
  ];
  // Keyed, so that changing the arrangement moves the buttons instead of making new ones.
  return (
    <View style={stacked ? styles.stacked : [styles.row, isWide && styles.rowWide]}>
      {stacked ? cells.reverse() : cells}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.md },
  rowWide: { justifyContent: 'flex-end' },
  stacked: { gap: spacing.sm },
  cell: { flex: 1 },
  cellWide: { minWidth: 140 },
});
