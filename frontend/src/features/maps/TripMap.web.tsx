import {
  Component,
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ComponentType,
  type ReactNode,
} from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { colors, radii, spacing } from '@/theme';

import { loadCanvas } from './loadCanvas';
import type { MapCanvasProps, MapMemory, MapStatus } from './MapLibreCanvas';
import type { TripMapProps } from './types';

export const mapSupported: boolean = true;

export const NO_PLACES_MESSAGE =
  'No activity here has a map location. Search for a place when editing an activity to add one.';
export const MAP_MESSAGES: Record<Exclude<MapStatus, 'ready'>, string> = {
  loading: 'Loading the map…',
  unsupported: "This browser can't show the map. Your itinerary is not affected.",
  failed: "The map couldn't be loaded. Check your connection and try again.",
  partial: "Some map details couldn't be loaded.",
};

/** Anything the renderer throws while rendering stays inside the map. */
class Boundary extends Component<
  { onError: () => void; children: ReactNode },
  { broken: boolean }
> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.broken ? null : this.props.children;
  }
}

/**
 * The web map. MapLibre is a separate chunk, asked for only once there is something to put on a map.
 * Failures stay here, with one "Reload map" that only the user presses.
 */
export function TripMap(props: TripMapProps) {
  const { places } = props;
  const [needed, setNeeded] = useState(places.length > 0);
  if (!needed && places.length > 0) setNeeded(true);
  const [Canvas, setCanvas] = useState<ComponentType<MapCanvasProps> | null>(null);
  const [status, setStatus] = useState<MapStatus>('loading');
  /** Each reload is a new map. */
  const [attempt, setAttempt] = useState(0);
  const wrapper = useRef<ComponentRef<typeof View>>(null);
  /** Where the camera was, across reloads and while the page is not shown. */
  const memoryRef = useRef<MapMemory>({ camera: null, fittedKey: null });

  useEffect(() => {
    if (!needed || Canvas) return;
    let wanted = true;
    loadCanvas().then(
      (module) => {
        if (wanted) setCanvas(() => module.MapLibreCanvas);
      },
      () => {
        if (wanted) setStatus('failed');
      },
    );
    return () => {
      wanted = false;
    };
  }, [needed, Canvas, attempt]);

  function reload() {
    // The button goes with this press: the focus stays with the map.
    (wrapper.current as unknown as HTMLElement | null)?.focus?.({ preventScroll: true });
    setStatus('loading');
    setAttempt((n) => n + 1);
  }

  if (!needed) {
    return (
      <View style={[styles.box, styles.empty]}>
        <Text color="muted" style={styles.center}>
          {props.emptyMessage ?? NO_PLACES_MESSAGE}
        </Text>
      </View>
    );
  }
  const message =
    status === 'ready'
      ? places.length
        ? ''
        : (props.emptyMessage ?? NO_PLACES_MESSAGE)
      : MAP_MESSAGES[status];
  return (
    <View ref={wrapper} tabIndex={-1} style={styles.wrapper}>
      {/* The room is taken before the renderer arrives, so that nothing moves when it does. */}
      {status !== 'unsupported' ? (
        <View style={[styles.box, { height: props.height }]}>
          {Canvas ? (
            <Boundary key={attempt} onError={() => setStatus('failed')}>
              <Canvas {...props} memoryRef={memoryRef} onStatus={setStatus} />
            </Boundary>
          ) : null}
        </View>
      ) : null}
      {/* Below the map, never over it: the credits inside the map stay readable. */}
      <View role="status">
        {message ? (
          <Text
            variant="caption"
            color={status === 'failed' || status === 'unsupported' ? 'error' : 'muted'}
          >
            {message}
          </Text>
        ) : null}
      </View>
      {status === 'failed' || status === 'partial' ? (
        <View style={styles.reload}>
          <Button label="Reload map" variant="secondary" onPress={reload} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: spacing.sm },
  box: {
    borderRadius: radii.md,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  empty: { padding: spacing.xl },
  center: { textAlign: 'center' },
  reload: { alignSelf: 'flex-start' },
});
