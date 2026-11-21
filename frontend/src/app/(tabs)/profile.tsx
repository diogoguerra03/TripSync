import { StyleSheet, View } from 'react-native';

import { ApiStatus } from '@/components/ApiStatus';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { Icon } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { colors, spacing, useLayout } from '@/theme';

export default function Profile() {
  const { isWide, isReady } = useLayout();
  // The wide layout already shows the API status in the sidebar. Wait until the layout is known so
  // a wide screen never mounts (and pings the API from) both.
  const showApiStatus = isReady && !isWide;

  return (
    <Screen title="Profile">
      <Card>
        <EmptyState
          icon={<Icon name="person-outline" color={colors.primary} size={32} />}
          title="Profile is coming soon"
          description="Your personal details and sign-out will live here."
        />
      </Card>
      {showApiStatus ? (
        <View style={styles.connection}>
          <Text variant="label" color="muted">
            Connection
          </Text>
          <ApiStatus />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  connection: { gap: spacing.xs },
});
