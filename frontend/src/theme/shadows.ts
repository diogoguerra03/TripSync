import type { ViewStyle } from 'react-native';

export const shadows: Record<'sm' | 'md' | 'lg', ViewStyle> = {
  sm: { boxShadow: '0 1px 3px rgba(16, 34, 43, 0.08)' },
  /** Floating, small: toasts. */
  md: { boxShadow: '0 8px 24px rgba(16, 34, 43, 0.16), 0 1px 3px rgba(16, 34, 43, 0.08)' },
  /** Floating, large: dialogs. */
  lg: { boxShadow: '0 12px 40px rgba(16, 34, 43, 0.28)' },
};
