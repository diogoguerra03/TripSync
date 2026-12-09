import { memo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {
  BOOKING_STATUSES,
  ROUTE_CATEGORIES,
  type BookingDto,
  type BookingStatus,
} from '@/api/bookings';
import { Badge, type BadgeTone } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { MenuList, type MenuOption } from '@/components/MenuList';
import { Text } from '@/components/Text';
import { focusNode, useVanishingFocus } from '@/features/checklists/vanishingFocus';
import { colors, MIN_TOUCH, radii, spacing, useLayout } from '@/theme';

import { targets } from './bookingCache';
import { canCopy } from './clipboard';
import { CATEGORY_ICON, CATEGORY_LABEL, STATUS_ICON, STATUS_LABEL } from './labels';
import { openableUrl, urlHost } from './logic';
import { bookingWhen } from './when';

export type BookingActions = {
  onEdit: (booking: BookingDto) => void;
  onDelete: (booking: BookingDto) => void;
  onStatus: (booking: BookingDto, status: BookingStatus) => void;
  onUnlinkExpense: (booking: BookingDto) => void;
  onCopy: (booking: BookingDto) => void;
  onOpenLink: (booking: BookingDto) => void;
  /** The card is about to go while the keyboard focus is in it (web). */
  onVanish: () => void;
};

type CardProps = BookingActions & {
  booking: BookingDto;
  /** The open menu: a target of `targets`, or null. */
  menu: string | null;
  onMenu: (menu: string | null) => void;
  /** The targets with a write in flight. */
  writing: ReadonlySet<string>;
  disabled: boolean;
  /**
   * The section is wide enough for a card laid out across: what and when side by side, the rest
   * below. Otherwise everything is stacked.
   */
  horizontal?: boolean;
};

const STATUS_TONE: Record<BookingStatus, BadgeTone> = {
  PLANNED: 'neutral',
  BOOKED: 'success',
  CANCELLED: 'neutral',
};

/** The name of a card for assistive technology. It never contains the confirmation reference. */
export const cardName = (b: BookingDto) =>
  `${CATEGORY_LABEL[b.category]}: ${b.title}, ${STATUS_LABEL[b.status]}`;

function Line({
  label,
  value,
  spoken,
}: {
  label: string;
  value: string;
  /** What a screen reader says for the value, when the short text is not enough. */
  spoken?: string;
}) {
  return (
    <View style={styles.line}>
      <Text variant="caption" color="muted" style={styles.lineLabel}>
        {label}
      </Text>
      <Text variant="caption" style={styles.lineValue} accessibilityLabel={spoken}>
        {value}
      </Text>
    </View>
  );
}

/**
 * A short text with a complete spoken form. Native reads the label of a text; the web's screen
 * readers mostly read what is written, so there the short text is hidden from them and the
 * complete one is written where only they find it.
 */
function SpokenText({
  text,
  spoken,
  variant,
  color,
}: {
  text: string;
  spoken: string;
  variant: 'label' | 'caption';
  color?: 'muted';
}) {
  if (Platform.OS !== 'web') {
    return (
      <Text variant={variant} color={color} accessibilityLabel={spoken}>
        {text}
      </Text>
    );
  }
  return (
    <>
      <Text variant={variant} color={color} aria-hidden>
        {text}
      </Text>
      <Text style={styles.spokenOnly}>{spoken}</Text>
    </>
  );
}

/** A separator that is only seen. */
const Dot = () => (
  <Text variant="caption" color="muted" aria-hidden>
    ·
  </Text>
);

/** A part of a card that can go while it has the focus: `onVanish` moves the focus first. */
function Vanishing({
  onVanish,
  style,
  role,
  label,
  children,
}: {
  onVanish: () => void;
  style: StyleProp<ViewStyle>;
  role: 'group' | 'note';
  label?: string;
  children: ReactNode;
}) {
  const ref = useVanishingFocus(onVanish);
  return (
    <View ref={ref} role={role} aria-label={label} style={style}>
      {children}
    </View>
  );
}

/**
 * Memoised: a menu or a write somewhere else in the section leaves this card alone.
 *
 * What it is (title, status, category and provider in one line) and when (local times after the
 * day's heading, the zones once by their city) come first; the reference, the link and the linked
 * records follow in one row; the address, the full zones and the whole notes are in Details.
 */
export const BookingCard = memo(function BookingCard({
  booking: b,
  menu,
  onMenu,
  writing,
  disabled,
  horizontal = false,
  onEdit,
  onDelete,
  onStatus,
  onUnlinkExpense,
  onCopy,
  onOpenLink,
  onVanish,
}: CardProps) {
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const { isWide } = useLayout();
  const [open, setOpen] = useState(false);
  const target = targets.booking(b.id);
  const menuOpen = menu === target;
  const busy = writing.has(target);
  const cancelled = b.status === 'CANCELLED';
  const transport = ROUTE_CATEGORIES.includes(b.category);
  const when = bookingWhen(b);
  const host = urlHost(b.url);
  const link = openableUrl(b.url);
  // The place on the card: its name, or the address when there is no name.
  const place = b.locationName ?? b.address;
  const addressApart = b.locationName && b.address ? b.address : null;
  const route = transport && (b.origin || b.destination);
  const hasDetails = Boolean(addressApart || when.zoneDetail.length > 0 || b.notes);
  // Someone may take away the last detail while they are open: they close, and stay closed.
  if (open && !hasDetails) setOpen(false);
  const meta = [CATEGORY_LABEL[b.category], b.provider].filter(Boolean).join(' · ');

  const options: MenuOption[] = [
    {
      key: 'edit',
      label: 'Edit booking',
      accessibilityLabel: `Edit ${b.title}`,
      icon: 'create-outline',
      opensSurface: true,
      onSelect: () => onEdit(b),
    },
    ...BOOKING_STATUSES.filter((status) => status !== b.status).map((status): MenuOption => ({
      key: `status-${status}`,
      label: `Mark as ${STATUS_LABEL[status].toLowerCase()}`,
      accessibilityLabel: `Mark ${b.title} as ${STATUS_LABEL[status].toLowerCase()}`,
      icon: STATUS_ICON[status],
      onSelect: () => onStatus(b, status),
    })),
  ];
  if (b.canDelete) {
    options.push({
      key: 'delete',
      label: 'Delete booking',
      accessibilityLabel: `Delete ${b.title}`,
      icon: 'trash-outline',
      danger: true,
      opensSurface: true,
      onSelect: () => onDelete(b),
    });
  }

  const menuButton = (
    <>
      <IconButton
        ref={trigger}
        icon="ellipsis-vertical"
        label={`Booking actions for ${b.title}`}
        expanded={menuOpen}
        disabled={disabled}
        loading={busy}
        onPress={() => onMenu(menuOpen ? null : target)}
      />
      {menuOpen ? (
        <MenuList
          label={`Booking actions for ${b.title}`}
          trigger={trigger}
          align="end"
          onClose={() => onMenu(null)}
          options={options}
        />
      ) : null}
    </>
  );

  const what = (
    <View style={[styles.header, horizontal && styles.column]}>
      <View style={styles.badgeIcon} aria-hidden>
        <Icon name={CATEGORY_ICON[b.category]} size={20} color={colors.onPrimarySoft} />
      </View>
      <View style={styles.title}>
        <Text
          variant="heading"
          accessibilityRole="header"
          aria-level={3}
          style={cancelled && styles.struck}
        >
          {b.title}
        </Text>
        <View style={styles.meta}>
          <Badge label={STATUS_LABEL[b.status]} tone={STATUS_TONE[b.status]} />
          <Text variant="caption" color="muted" style={styles.shrinks}>
            {meta}
          </Text>
        </View>
      </View>
      {horizontal ? null : menuButton}
    </View>
  );

  const hasWhen = Boolean(when.times || when.duration || when.nights || route || place);
  const whenBlock = hasWhen ? (
    <View style={[styles.when, horizontal ? styles.column : styles.indented]}>
      {when.times || when.duration || when.nights ? (
        <View style={styles.timeRow}>
          {when.times ? (
            <SpokenText variant="label" text={when.times.text} spoken={when.times.spoken} />
          ) : null}
          {when.duration ? (
            <>
              {when.times ? <Dot /> : null}
              <SpokenText
                variant="caption"
                color="muted"
                text={when.duration.text}
                spoken={when.duration.spoken}
              />
            </>
          ) : null}
          {when.nights ? (
            <>
              {when.times || when.duration ? <Dot /> : null}
              <SpokenText
                variant="caption"
                color="muted"
                text={when.nights.text}
                spoken={when.nights.spoken}
              />
            </>
          ) : null}
        </View>
      ) : null}
      {route ? (
        <Text
          variant="caption"
          accessibilityLabel={`From ${b.origin ?? 'unknown'} to ${b.destination ?? 'unknown'}`}
        >
          {`${b.origin ?? '?'} → ${b.destination ?? '?'}`}
        </Text>
      ) : null}
      {place ? (
        <Text variant="caption" color="muted">
          {place}
        </Text>
      ) : null}
      {when.zones ? (
        // Seen only: the times above already say their zones in full.
        <Text variant="caption" color="muted" aria-hidden>
          {when.zones}
        </Text>
      ) : null}
    </View>
  ) : null;

  const chips =
    b.activity || b.expense ? (
      <View style={styles.chips} role="list" aria-label={`Linked to ${b.title}`}>
        {b.activity ? (
          <View role="listitem" style={styles.chip}>
            <Icon name="map-outline" size={14} color={colors.onPrimarySoft} />
            <Text variant="caption" style={styles.chipText}>
              {`Activity: ${b.activity.title}`}
            </Text>
          </View>
        ) : null}
        {b.expense ? (
          <View role="listitem" style={styles.chip}>
            <Icon name="receipt-outline" size={14} color={colors.onPrimarySoft} />
            <Text variant="caption" style={styles.chipText}>
              {`Expense: ${b.expense.title}`}
            </Text>
          </View>
        ) : null}
      </View>
    ) : null;

  const hasFooter = Boolean(b.confirmationRef || (link && host) || chips || hasDetails);

  return (
    <Card padding="dense" style={cancelled && styles.cancelled}>
      <Vanishing role="group" label={cardName(b)} style={styles.content} onVanish={onVanish}>
        {horizontal ? (
          <View style={styles.across}>
            {what}
            {whenBlock}
            {menuButton}
          </View>
        ) : (
          <>
            {what}
            {whenBlock}
          </>
        )}

        {b.notes && !open ? (
          <Text variant="caption" color="muted" numberOfLines={2} style={styles.indented}>
            {b.notes}
          </Text>
        ) : null}

        {hasFooter ? (
          <View style={[styles.footer, styles.indented]}>
            {b.confirmationRef ? (
              <View style={styles.reference}>
                <Text variant="caption" color="muted">
                  Confirmation
                </Text>
                <Text variant="label" selectable style={styles.shrinks}>
                  {b.confirmationRef}
                </Text>
                {canCopy() ? (
                  <IconButton
                    icon="copy-outline"
                    iconSize={18}
                    label={`Copy confirmation reference for ${b.title}`}
                    onPress={() => onCopy(b)}
                  />
                ) : null}
              </View>
            ) : null}
            {link && host ? (
              <Pressable
                role="link"
                accessibilityRole="link"
                accessibilityLabel={`Open booking link for ${b.title} (${host})`}
                onPress={() => onOpenLink(b)}
                style={({ pressed }) => [styles.link, pressed && styles.pressed]}
              >
                <Icon name="open-outline" size={16} color={colors.primary} />
                <Text variant="label" color="primary" style={styles.linkText}>
                  {host}
                </Text>
              </Pressable>
            ) : null}
            {chips}
            {hasDetails ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Details of ${b.title}`}
                accessibilityState={{ expanded: open }}
                aria-expanded={open}
                onPress={() => setOpen(!open)}
                style={({ pressed }) => [styles.more, pressed && styles.pressed]}
              >
                <Text variant="label" color="primary">
                  Details
                </Text>
                <Icon
                  name={open ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={colors.primary}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {open ? (
          <View style={[styles.details, styles.indented]}>
            {addressApart ? <Line label="Address" value={addressApart} /> : null}
            {when.zoneDetail.map((z) => (
              <Line key={z.label} label={z.label} value={z.zone} />
            ))}
            {b.notes ? <Line label="Notes" value={b.notes} /> : null}
          </View>
        ) : null}

        {b.expenseDeleted ? (
          <Vanishing
            role="note"
            style={[styles.deleted, styles.deletedCompact, styles.indented]}
            // Unlinked: the card stays, so the focus goes to its menu button.
            onVanish={() => focusNode(trigger.current)}
          >
            <Text variant="caption" color="error" style={styles.deletedText}>
              The linked expense was deleted.
            </Text>
            <Button
              label="Unlink expense"
              accessibilityLabel={`Unlink the deleted expense from ${b.title}`}
              variant={isWide ? 'secondary' : 'ghost'}
              disabled={disabled}
              loading={busy}
              onPress={() => onUnlinkExpense(b)}
            />
          </Vanishing>
        ) : null}
      </Vanishing>
    </Card>
  );
});

/** The category picture and the gap after it: what lines up under the title. */
const ICON = 36;

const styles = StyleSheet.create({
  content: { gap: spacing.sm },
  cancelled: { opacity: 0.72, borderStyle: 'dashed' },
  struck: { textDecorationLine: 'line-through' },
  across: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg },
  column: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0 },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  badgeIcon: {
    width: ICON,
    height: ICON,
    borderRadius: radii.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1, minWidth: 0, gap: spacing.xs },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: spacing.sm,
    rowGap: 2,
  },
  when: { gap: 2 },
  // Under the title, past the category picture.
  indented: { marginLeft: ICON + spacing.sm },
  // Web only (`SpokenText`): in the page for screen readers, out of sight.
  spokenOnly: {
    position: 'absolute',
    width: 1,
    height: 1,
    margin: -1,
    padding: 0,
    overflow: 'hidden',
    opacity: 0,
  },
  timeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.xs,
  },
  lineLabel: { minWidth: 96 },
  line: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm },
  lineValue: { flexShrink: 1, minWidth: 0 },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.md,
  },
  reference: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: MIN_TOUCH,
    maxWidth: '100%',
  },
  linkText: { textDecorationLine: 'underline', flexShrink: 1, minWidth: 0 },
  more: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    marginLeft: 'auto',
  },
  details: {
    gap: spacing.xs,
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  shrinks: { flexShrink: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingVertical: spacing.xs },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    maxWidth: '100%',
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
  },
  chipText: { color: colors.onPrimarySoft, flexShrink: 1, minWidth: 0 },
  deleted: {
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.errorBorder,
    backgroundColor: colors.errorSoft,
  },
  // The notice and its action side by side, wrapping only when they must.
  deletedCompact: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  deletedText: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
});
