import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Banner } from '@/components/Banner';
import { Button } from '@/components/Button';
import { useToast } from '@/components/feedback';
import { useAuth } from '@/features/auth/AuthProvider';

import type { PendingKind } from './financeCache';
import type { Marker } from './markerTypes';
import { describeFinanceError, UNCHECKED_MESSAGES } from './messages';
import { useFinanceWrites } from './useFinanceWrites';

/**
 * An earlier submission whose result is not known and whose details are gone. Nothing happens by
 * itself: the person asks, knowing that what was not recorded by then never will be.
 */
export function UncheckedNotice({
  tripId,
  kind,
  orphans,
}: {
  tripId: string;
  kind: PendingKind;
  orphans: Marker[];
}) {
  const userId = useAuth().user?.id ?? null;
  const toast = useToast();
  const writes = useFinanceWrites(tripId);
  const [problem, setProblem] = useState<string | null>(null);
  const checking = writes.running.includes(`check-${kind}`);
  /** Answered "at capacity": it stays unresolved, and the others can still be checked. */
  const [stuck, setStuck] = useState<readonly string[]>([]);
  const marker = orphans.find((m) => !stuck.includes(m.clientKey)) ?? orphans[0];
  const text = UNCHECKED_MESSAGES[kind];
  if (!marker || userId === null) return null;

  async function check() {
    setProblem(null);
    const outcome = await writes.check(kind, marker.clientKey);
    switch (outcome.kind) {
      case 'recorded':
      case 'deleted':
      case 'cancelled':
        try {
          toast[outcome.kind === 'recorded' ? 'success' : 'info'](text[outcome.kind], {
            id: `check:${tripId}:${kind}`,
          });
        } catch {
          // A toast is a courtesy.
        }
        return;
      case 'full':
        setStuck((keys) => [...keys, marker.clientKey]);
        setProblem(text.full);
        return;
      case 'unknown':
        setProblem(text.unknown);
        return;
      case 'unavailable':
        setProblem(text.unknown);
        return;
      case 'failed':
        setProblem(describeFinanceError(outcome.error));
        return;
    }
  }

  return (
    <View style={styles.notice}>
      <Banner
        tone="error"
        message={`${text.waiting}${orphans.length > 1 ? ` (${orphans.length} to check)` : ''} ${text.explain}`}
        action={
          <Button
            label="Check what happened"
            variant="secondary"
            loading={checking}
            onPress={() => void check()}
          />
        }
      />
      {problem ? <Banner tone="error" message={problem} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ notice: { gap: 8 } });
