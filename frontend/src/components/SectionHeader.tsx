import type { ComponentRef, ReactNode, Ref } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/Text';
import { radii, spacing } from '@/theme';

type SectionHeaderProps = {
  title: string;
  /** A short line under the title, e.g. a count. */
  detail?: string | null;
  /** The section's one contextual action. It goes below the title when both do not fit. */
  action?: ReactNode;
  /** Lets focus be put on the heading, e.g. when the row that held it is gone. */
  ref?: Ref<ComponentRef<typeof View>>;
};

/** The heading of a section of a page: a level 2 title, with an optional detail and action. */
export function SectionHeader({ title, detail, action, ref }: SectionHeaderProps) {
  return (
    <View style={styles.header}>
      {/* Focusable from code only (never a tab stop), and only when someone asks for it. */}
      <View ref={ref} tabIndex={ref ? -1 : undefined} style={styles.text}>
        <Text variant="heading" accessibilityRole="header" aria-level={2}>
          {title}
        </Text>
        {detail ? (
          <Text variant="caption" color="muted">
            {detail}
          </Text>
        ) : null}
      </View>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.md,
    rowGap: spacing.sm,
  },
  // No fixed basis: the title takes the width its words need, so a narrow screen moves the action
  // to the next line before it squeezes the title.
  text: { flexGrow: 1, flexShrink: 1, gap: 2, borderRadius: radii.md },
});
