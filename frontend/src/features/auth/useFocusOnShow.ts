import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/** Web: the control that had the focus is gone with the previous step; this one takes it. */
export function useFocusOnShow<T>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (Platform.OS === 'web') (ref.current as { focus?: () => void } | null)?.focus?.();
  }, []);
  return ref;
}
