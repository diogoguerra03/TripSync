import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';

import type { Icon } from '@/components/Icon';
import { colors } from '@/theme';

export type FeedbackVariant = 'success' | 'error' | 'warning' | 'info' | 'danger';

type IconName = ComponentProps<typeof Icon>['name'];

export type VariantStyle = {
  icon: IconName;
  /** Icon and accent color. */
  color: ColorValue;
  /** Lightly tinted background of the icon circle. */
  tint: ColorValue;
};

/**
 * The look of each variant, shared by toasts and dialogs. The meaning never rests on color alone:
 * every variant has its own icon. The tints of success and error are the ones the inline Banner uses.
 */
export const variantStyles: Record<FeedbackVariant, VariantStyle> = {
  success: { icon: 'checkmark-circle', color: colors.ok, tint: colors.successSoft },
  error: { icon: 'close-circle', color: colors.error, tint: colors.errorSoft },
  warning: { icon: 'warning', color: colors.accentStrong, tint: colors.accentSoft },
  info: { icon: 'information-circle', color: colors.primary, tint: colors.primarySoft },
  danger: { icon: 'alert-circle', color: colors.error, tint: colors.errorSoft },
};
