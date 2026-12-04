import { skipToken, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { router, useIsFocused } from 'expo-router';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { isTripUnavailable, TRIP_UNAVAILABLE_MESSAGE } from '@/api/describeError';
import { getTrip } from '@/api/trips';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { AlertContext } from '@/components/feedback/alertContext';
import { ToastContext, ToastScopeContext } from '@/components/feedback/toastContext';
import { Icon } from '@/components/Icon';
import { Screen } from '@/components/Screen';
import { useAuth } from '@/features/auth/AuthProvider';
import { tripKeys } from '@/features/trips/useTrips';
import { colors } from '@/theme';

import { createConnection, GRACE_MS, type LiveStatus } from './connection';
import { LiveContext } from './liveContext';
import { keepPurged, purgeTrip, releasePurged } from './purge';
import { retryStateOf } from './retries';
import { openTripStream } from './transport';
import { useAppVisible } from './useAppVisible';
import { createUpdates } from './updates';

/** This app is itself taking the account out of the trip: those flows say what happens. */
const exiting = (leave: unknown, del: unknown) =>
  leave === 'leaving' || del === 'deleting' || del === 'verifying';

function isExiting(client: QueryClient, userId: string, tripId: string) {
  return exiting(
    client.getQueryData(tripKeys.leaveStatus(userId, tripId)),
    client.getQueryData(tripKeys.deleteStatus(userId, tripId)),
  );
}

/** Watches one of those states without asking or keeping anything of its own. */
function useStored(queryKey: readonly unknown[]): unknown {
  return useQuery({ queryKey, queryFn: skipToken, staleTime: Infinity, gcTime: Infinity }).data;
}

/**
 * Live updates for the pages of one trip: one stream while a page of this trip is the one in front
 * and the app is visible, kept for `GRACE_MS` after that (nothing is read meanwhile). When the
 * server says this account is out of the trip, the pages are replaced (so they stop reading and
 * forget what they held), the cache is purged and the trip's messages are taken away.
 */
export function TripRealtime({ tripId, children }: { tripId: string; children: ReactNode }) {
  const userId = useAuth().user?.id ?? null;
  const client = useQueryClient();
  const alerts = useContext(AlertContext);
  const toasts = useContext(ToastContext);
  // Kept in refs: a new api object must not restart the stream.
  const questions = useRef(alerts);
  const messages = useRef(toasts);
  useEffect(() => {
    questions.current = alerts;
    messages.current = toasts;
  }, [alerts, toasts]);
  const toastScope = `trip:${tripId}`;
  const focused = useIsFocused();
  const visible = useAppVisible();
  const leave = useStored(tripKeys.leaveStatus(userId, tripId));
  const del = useStored(tripKeys.deleteStatus(userId, tripId));
  const scope = `${userId}:${tripId}`;
  const [lost, setLost] = useState<string | null>(null);
  const [shown, setShown] = useState<{ scope: string; status: LiveStatus }>({
    scope,
    status: 'ok',
  });
  const controls = useRef<{ refresh: () => void; look: (front: boolean) => void } | null>(null);

  // Coming back to a trip that was shown as gone asks the server again (it may have been rejoined).
  const [wasFocused, setWasFocused] = useState(focused);
  if (wasFocused !== focused) {
    setWasFocused(focused);
    if (focused && lost !== null) setLost(null);
  }
  const gone = lost === scope;
  /** There is something to follow. Leaving, deleting and losing the trip end the stream at once. */
  const alive = userId !== null && Boolean(tripId) && !gone && !exiting(leave, del);
  const inFront = focused && visible;

  // Before the effect below, which reads it when it creates a connection.
  const front = useRef(inFront);
  useEffect(() => {
    front.current = inFront;
    controls.current?.look(inFront);
  }, [inFront]);

  useEffect(() => {
    if (!alive || userId === null) return;
    const scope = `${userId}:${tripId}`;
    const updates = createUpdates(client, userId, tripId);
    let over = false;
    const lose = () => {
      if (over || isExiting(client, userId, tripId)) return;
      setLost(scope);
      // A question or a message left open may name what is in the trip.
      questions.current?.dismissScope(`trip:${tripId}`);
      messages.current?.revoke(`trip:${tripId}`);
      purgeTrip(client, userId, tripId);
      keepPurged(client, userId, tripId);
    };
    const connection = createConnection({
      retries: retryStateOf(client, userId),
      open: (signal) => openTripStream(tripId, userId, signal),
      onReady: updates.resync,
      onChange: updates.changed,
      onLost: lose,
      confirmLost: async (signal) => {
        try {
          await getTrip(tripId, signal, userId);
          return false;
        } catch (error) {
          if (over || !isTripUnavailable(error)) return false;
          lose();
          return true;
        }
      },
      onPoll: updates.resync,
      onStatus: (status) => setShown({ scope, status }),
    });
    let started = false;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let awaySince: number | null = null;
    const look = (inFront: boolean) => {
      clearTimeout(idle);
      if (!inFront) {
        if (!started) return;
        updates.hold(true);
        awaySince ??= Date.now();
        idle = setTimeout(connection.pause, Math.max(0, awaySince + GRACE_MS - Date.now()));
        return;
      }
      // A suspended app may not have run the timer: a stream that old is not to be trusted.
      if (awaySince !== null && Date.now() - awaySince >= GRACE_MS) connection.pause();
      awaySince = null;
      // What was held is read at once; a stream that was closed meanwhile reads all again at its
      // `ready`.
      if (started) connection.resume();
      else {
        started = true;
        connection.start();
      }
      updates.hold(false);
    };
    controls.current = {
      refresh: () => {
        updates.resync();
        connection.retryNow();
      },
      look,
    };
    look(front.current);
    return () => {
      over = true;
      controls.current = null;
      clearTimeout(idle);
      connection.stop();
      updates.dispose();
      // The next stream starts with nothing to say.
      setShown({ scope, status: 'ok' });
    };
  }, [client, alive, tripId, userId]);

  // Opened, or looked at again: what a lost access took away may be asked for anew.
  useEffect(() => {
    if (gone || userId === null) return;
    releasePurged(client, userId, tripId);
    messages.current?.restore(`trip:${tripId}`);
  }, [client, gone, tripId, userId]);

  const refresh = useCallback(() => controls.current?.refresh(), []);
  const status = alive && shown.scope === scope ? shown.status : 'ok';
  const value = useMemo(() => ({ status, refresh }), [status, refresh]);

  return (
    <LiveContext.Provider value={value}>
      {gone ? (
        <Screen title="Trip details">
          <EmptyState
            icon={<Icon name="alert-circle-outline" color={colors.primary} size={32} />}
            title="Trip not found"
            description={TRIP_UNAVAILABLE_MESSAGE}
            action={<Button label="Back to My Trips" onPress={() => router.navigate('/')} />}
          />
        </Screen>
      ) : (
        <ToastScopeContext.Provider value={toastScope}>{children}</ToastScopeContext.Provider>
      )}
    </LiveContext.Provider>
  );
}
