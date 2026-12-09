import { useRef, useState, type ComponentProps, type ComponentRef, type Ref } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { BOOKING_CATEGORIES, BOOKING_STATUSES, type BookingDto } from '@/api/bookings';
import { Icon } from '@/components/Icon';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { Text } from '@/components/Text';
import { focusNode, useVanishingFocus } from '@/features/checklists/vanishingFocus';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import { CATEGORY_ICON, CATEGORY_LABEL, STATUS_ICON, STATUS_LABEL } from './labels';
import { categoryCounts, statusCounts, type CategoryFilter, type StatusFilter } from './logic';

type IconName = ComponentProps<typeof Icon>['name'];

const bookingsWord = (n: number) => `${n} ${n === 1 ? 'booking' : 'bookings'}`;

type Props = {
  bookings: BookingDto[];
  category: CategoryFilter;
  status: StatusFilter;
  onCategory: (category: CategoryFilter) => void;
  onStatus: (status: StatusFilter) => void;
  /** Off while the empty result below offers its own way to clear. */
  showClear?: boolean;
  /** The section is the one being looked at: a menu closes when it is not. */
  active?: boolean;
  disabled?: boolean;
};

/**
 * Two compact choices in one row, each a button that says what is chosen and opens a menu: the
 * categories this trip has (with their counts under the chosen status) and the statuses (with
 * their counts under the chosen category). Categories with no booking are left out, unless one is
 * the current choice. "Clear" appears while either is narrowed.
 */
export function BookingFilters({
  bookings,
  category,
  status,
  onCategory,
  onStatus,
  showClear = true,
  active = true,
  disabled,
}: Props) {
  const [open, setOpen] = useState<'category' | 'status' | null>(null);
  // A menu floats above the page: it closes when the section is not looked at or gets busy.
  if (open !== null && (!active || disabled)) setOpen(null);
  const categoryButton = useRef<ComponentRef<typeof View>>(null);
  const statusButton = useRef<ComponentRef<typeof View>>(null);
  const byCategory = categoryCounts(bookings, status);
  const byStatus = statusCounts(bookings, category);
  const narrowed = category !== 'ALL' || status !== 'ALL';

  const categoryOptions: MenuOption[] = [
    {
      key: 'ALL',
      label: `All categories (${byCategory.ALL})`,
      accessibilityLabel: `All categories, ${bookingsWord(byCategory.ALL)}`,
      icon: 'pricetags-outline',
      checked: category === 'ALL',
      onSelect: () => onCategory('ALL'),
    },
    ...BOOKING_CATEGORIES.filter((c) => (byCategory[c] ?? 0) > 0 || c === category).map(
      (c): MenuOption => ({
        key: c,
        label: `${CATEGORY_LABEL[c]} (${byCategory[c] ?? 0})`,
        accessibilityLabel: `${CATEGORY_LABEL[c]}, ${bookingsWord(byCategory[c] ?? 0)}`,
        icon: CATEGORY_ICON[c],
        checked: category === c,
        onSelect: () => onCategory(c),
      }),
    ),
  ];
  const statusOptions: MenuOption[] = [
    {
      key: 'ALL',
      label: `Any status (${byStatus.ALL})`,
      accessibilityLabel: `Any status, ${bookingsWord(byStatus.ALL)}`,
      icon: 'checkmark-done-outline',
      checked: status === 'ALL',
      onSelect: () => onStatus('ALL'),
    },
    ...BOOKING_STATUSES.map((s): MenuOption => ({
      key: s,
      label: `${STATUS_LABEL[s]} (${byStatus[s] ?? 0})`,
      accessibilityLabel: `${STATUS_LABEL[s]}, ${bookingsWord(byStatus[s] ?? 0)}`,
      icon: STATUS_ICON[s],
      checked: status === s,
      onSelect: () => onStatus(s),
    })),
  ];

  return (
    <View style={styles.row}>
      <FilterButton
        ref={categoryButton}
        icon={category === 'ALL' ? 'pricetags-outline' : CATEGORY_ICON[category]}
        text={category === 'ALL' ? 'Category' : CATEGORY_LABEL[category]}
        label={`Category: ${category === 'ALL' ? 'all categories' : CATEGORY_LABEL[category]}`}
        active={category !== 'ALL'}
        open={open === 'category'}
        disabled={disabled}
        onPress={() => setOpen(open === 'category' ? null : 'category')}
      />
      <FilterButton
        ref={statusButton}
        icon={status === 'ALL' ? 'checkmark-done-outline' : STATUS_ICON[status]}
        text={status === 'ALL' ? 'Status' : STATUS_LABEL[status]}
        label={`Status: ${status === 'ALL' ? 'any status' : STATUS_LABEL[status]}`}
        active={status !== 'ALL'}
        open={open === 'status'}
        disabled={disabled}
        onPress={() => setOpen(open === 'status' ? null : 'status')}
      />
      {narrowed && showClear ? (
        <ClearButton
          disabled={disabled}
          onClear={() => {
            onCategory('ALL');
            onStatus('ALL');
          }}
          // Clear goes once it has cleared: the focus goes to the first filter.
          onVanish={() => focusNode(categoryButton.current)}
        />
      ) : null}
      {open === 'category' ? (
        <MenuList
          label="Filter by category"
          trigger={categoryButton}
          onClose={() => setOpen(null)}
          options={categoryOptions}
        />
      ) : null}
      {open === 'status' ? (
        <MenuList
          label="Filter by status"
          trigger={statusButton}
          onClose={() => setOpen(null)}
          options={statusOptions}
        />
      ) : null}
    </View>
  );
}

function ClearButton({
  disabled,
  onClear,
  onVanish,
}: {
  disabled?: boolean;
  onClear: () => void;
  onVanish: () => void;
}) {
  const ref = useVanishingFocus(onVanish);
  return (
    <View ref={ref}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Clear filters"
        accessibilityState={{ disabled: Boolean(disabled) }}
        disabled={disabled || undefined}
        onPress={disabled ? undefined : onClear}
        style={({ pressed }) => [
          styles.clear,
          pressed && styles.pressed,
          disabled && styles.disabled,
        ]}
      >
        <Icon name="close" size={16} color={colors.primary} />
        <Text variant="label" color="primary">
          Clear
        </Text>
      </Pressable>
    </View>
  );
}

type ButtonProps = {
  ref: Ref<ComponentRef<typeof View>>;
  icon: IconName;
  text: string;
  label: string;
  active: boolean;
  open: boolean;
  disabled?: boolean;
  onPress: () => void;
};

/** A pill that says what is chosen: tinted while it narrows the list. */
function FilterButton({ ref, icon, text, label, active, open, disabled, onPress }: ButtonProps) {
  const tint = active ? colors.onPrimarySoft : colors.text;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open, disabled: Boolean(disabled) }}
      aria-expanded={open}
      aria-haspopup="menu"
      disabled={disabled || undefined}
      onPress={disabled ? undefined : onPress}
      style={({ pressed }) => [
        styles.pill,
        active && styles.pillActive,
        pressed && styles.pressed,
        disabled && styles.disabled,
      ]}
    >
      <Icon name={icon} size={16} color={tint} />
      <Text variant="label" style={[styles.pillText, { color: tint }]} numberOfLines={1}>
        {text}
      </Text>
      <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} color={tint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH,
    maxWidth: '100%',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  pillActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  pillText: { flexShrink: 1, minWidth: 0 },
  clear: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH,
    paddingHorizontal: spacing.sm,
  },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});
