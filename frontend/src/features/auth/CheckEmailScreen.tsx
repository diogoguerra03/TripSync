import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { colors, radii } from '@/theme';

import { AuthLayout } from './AuthLayout';

/**
 * Shown after sign-up when no session came back. It deliberately says nothing about whether the
 * address was new or already registered.
 */
export function CheckEmailScreen() {
  return (
    <AuthLayout
      title="Check your email"
      badge={
        <View style={styles.badge}>
          <Icon name="mail-outline" size={36} color={colors.primary} />
        </View>
      }
    >
      <Text>
        If the address can be used for a new account, we have sent you a message with a link to
        confirm it. Open the link, then sign in.
      </Text>
      <Text color="muted">It can take a few minutes. Remember to look in your spam folder.</Text>
      <Button label="Back to sign in" onPress={() => router.replace('/login')} />
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  badge: {
    width: 72,
    height: 72,
    borderRadius: radii.pill,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
