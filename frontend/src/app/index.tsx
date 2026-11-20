import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { fetchHealth } from '@/api/health';
import { colors } from '@/theme';

type Status = 'checking' | 'online' | 'offline';

export default function Home() {
  const [status, setStatus] = useState<Status>('checking');

  useEffect(() => {
    fetchHealth()
      .then(() => setStatus('online'))
      .catch(() => setStatus('offline'));
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.title}>TripSync</Text>
      <Text
        style={[
          styles.status,
          status === 'online' && styles.ok,
          status === 'offline' && styles.error,
        ]}
      >
        API: {status}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  title: { fontSize: 36, fontWeight: '700', color: colors.text },
  status: { marginTop: 12, color: colors.muted },
  ok: { color: colors.ok },
  error: { color: colors.error },
});
