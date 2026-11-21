import { Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { colors, typography, type ColorName, type TextVariant } from '@/theme';

type TextProps = RNTextProps & {
  variant?: TextVariant;
  color?: ColorName;
};

export function Text({ variant = 'body', color = 'text', style, ...props }: TextProps) {
  return <RNText {...props} style={[typography[variant], { color: colors[color] }, style]} />;
}
