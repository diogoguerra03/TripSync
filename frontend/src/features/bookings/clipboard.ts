import { Platform } from 'react-native';

/**
 * Whether this device can copy text without a native module the project does not have. The web has
 * the browser's clipboard; on a phone the reference is shown as selectable text instead.
 */
export function canCopy(): boolean {
  return (
    Platform.OS === 'web' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.writeText === 'function'
  );
}

/** Copies the text; false when it could not be (no permission, no clipboard). Never logs it. */
export async function copyText(text: string): Promise<boolean> {
  if (!canCopy()) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
