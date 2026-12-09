import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import type { InviteeInvitationDto } from '@/api/invitations';
import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Icon } from '@/components/Icon';
import { SectionHeader } from '@/components/SectionHeader';
import { Text } from '@/components/Text';
import { countryName } from '@/features/trips/countries';
import { formatDateRange, formatInstant } from '@/features/trips/format';
import { colors, focusRingInset, MIN_TOUCH, radii, spacing } from '@/theme';

import { invitationHref } from './hrefs';
import {
  expiresText,
  FALLBACK_TRIP_NAME,
  inboxHeading,
  inboxNote,
  INBOX_LOADING_MESSAGE,
  inboxLoadError,
  INBOX_RETRY_ACCESSIBILITY_LABEL,
  INBOX_RETRY_LABEL,
  inboxRowLabel,
  INBOX_ROW_HINT,
  inboxShowAllLabel,
  INBOX_SHOW_ALL_HINT,
  INBOX_SHOW_FEWER_HINT,
  INBOX_SHOW_FEWER_LABEL,
  invitedByText,
} from './messages';
import { useMyInvitations, type InboxResult } from './useMyInvitations';

/** The longest the Retry button stays off after a 429, however long `Retry-After` is. */
export const MAX_INBOX_COOLDOWN_SECONDS = 60;

/** Rows shown before "Show all": the inbox can hold up to 100, My Trips should stay about trips. */
export const COLLAPSED_ROWS = 3;

function InvitationRow({ invitation }: { invitation: InviteeInvitationDto }) {
  const { trip, invitedBy } = invitation;
  const name = trip?.name ?? FALLBACK_TRIP_NAME;
  const destination = trip
    ? `${trip.destinationCity}, ${countryName(trip.destinationCountry)}`
    : null;
  const dates = trip ? formatDateRange(trip.startDate, trip.endDate) : null;
  const expiry = formatInstant(invitation.expiresAt);
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={inboxRowLabel(name)}
      accessibilityHint={INBOX_ROW_HINT}
      onPress={() => router.push(invitationHref(invitation.id))}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      // The web draws its ring from the style sheet, inside the clipping card.
      {...(Platform.OS === 'web' ? { dataSet: { focus: 'inset' } } : {})}
      style={({ pressed }) => [
        styles.row,
        pressed && styles.rowPressed,
        focused && Platform.OS !== 'web' && styles.focused,
      ]}
    >
      <View style={styles.text}>
        <Text variant="heading" numberOfLines={1}>
          {name}
        </Text>
        {destination ? (
          <Text color="muted" numberOfLines={1}>
            {destination}
          </Text>
        ) : null}
        {dates ? <Text variant="label">{dates}</Text> : null}
        {invitedBy ? (
          <Text variant="caption" color="muted" numberOfLines={1}>
            {invitedByText(invitedBy.displayName)}
          </Text>
        ) : null}
        {expiry ? (
          <Text variant="caption" color="muted">
            {expiresText(expiry)}
          </Text>
        ) : null}
      </View>
      {/* The row opens the invitation: say so with the usual trailing chevron (decorative). */}
      <Icon name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

/**
 * Presentational part of the inbox card: loading and failure are inline and never replace anything
 * else on My Trips; with nothing pending (and no failure) it renders nothing. A count appears only
 * for a list that was just read successfully (`useMyInvitations` reports no items after a failure).
 */
export function PendingInvitationsView({
  items,
  isLoading,
  isFetching,
  error,
  refetch,
}: InboxResult) {
  const [expanded, setExpanded] = useState(false);
  const note = error ? inboxNote(error) : null;
  const waitSeconds = note?.waitSeconds;
  // The server asked to wait (429): a hint that keeps Retry off for that long (60 s at most). The
  // failure whose wait is over is remembered, so a new failure starts its own wait.
  const [waited, setWaited] = useState<Error | null>(null);
  const cooling = error !== null && waitSeconds !== undefined && waited !== error;
  useEffect(() => {
    if (!error || waitSeconds === undefined) return;
    const timer = setTimeout(
      () => setWaited(error),
      Math.min(waitSeconds, MAX_INBOX_COOLDOWN_SECONDS) * 1000,
    );
    return () => clearTimeout(timer);
  }, [error, waitSeconds]);

  if (isLoading) return <Banner tone="info" message={INBOX_LOADING_MESSAGE} />;
  if (error) {
    // Informational, not an error: nothing is broken that a retry would fix (or the server asked
    // to wait). Never replaces the trips; no automatic retry, no toast.
    return (
      <Banner
        tone={note ? 'info' : 'error'}
        message={note ? note.text : inboxLoadError(error)}
        action={
          !note || note.retry ? (
            <Button
              label={INBOX_RETRY_LABEL}
              accessibilityLabel={INBOX_RETRY_ACCESSIBILITY_LABEL}
              variant="secondary"
              onPress={refetch}
              disabled={isFetching || cooling}
            />
          ) : undefined
        }
      />
    );
  }
  if (items.length === 0) return null;

  const collapsible = items.length > COLLAPSED_ROWS;
  const shown = expanded || !collapsible ? items : items.slice(0, COLLAPSED_ROWS);
  return (
    <View style={styles.section}>
      <SectionHeader title={inboxHeading(items.length)} />
      <Card>
        {shown.map((invitation, index) => (
          <View key={invitation.id} style={index > 0 ? styles.divided : undefined}>
            <InvitationRow invitation={invitation} />
          </View>
        ))}
      </Card>
      {collapsible ? (
        <Button
          label={expanded ? INBOX_SHOW_FEWER_LABEL : inboxShowAllLabel(items.length)}
          variant="ghost"
          accessibilityHint={expanded ? INBOX_SHOW_FEWER_HINT : INBOX_SHOW_ALL_HINT}
          onPress={() => setExpanded(!expanded)}
        />
      ) : null}
    </View>
  );
}

/** The inbox card at the top of My Trips. */
export function PendingInvitations() {
  return <PendingInvitationsView {...useMyInvitations()} />;
}

const styles = StyleSheet.create({
  section: { gap: spacing.md },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    cursor: 'pointer',
  },
  text: { flex: 1, minWidth: 0, gap: spacing.xs },
  rowPressed: { backgroundColor: colors.surfaceMuted },
  divided: { borderTopWidth: 1, borderTopColor: colors.border },
  focused: { ...focusRingInset, borderRadius: radii.md },
});
