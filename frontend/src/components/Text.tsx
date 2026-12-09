import type { ComponentRef, Ref } from 'react';
import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { colors, typography, type ColorName, type TextVariant } from '@/theme';

type TextProps = RNTextProps & {
  variant?: TextVariant;
  color?: ColorName;
  /** The underlying text (a DOM element on the web), e.g. to measure it. */
  ref?: Ref<ComponentRef<typeof RNText>>;
};

export function Text({ variant = 'body', color = 'text', style, ...props }: TextProps) {
  return <RNText {...props} style={[typography[variant], { color: colors[color] }, style]} />;
}
