import { Link, type Href } from 'expo-router';
import { StyleSheet } from 'react-native';

import { Text } from '@/components/Text';
import { MIN_TOUCH } from '@/theme';

/** "Prompt  Link" pair for the bottom of an auth form. */
export function AuthFooterLink({
  prompt,
  label,
  href,
}: {
  prompt: string;
  label: string;
  href: Href;
}) {
  return (
    <>
      <Text color="muted">{prompt}</Text>
      <Link href={href} accessibilityRole="link" style={styles.link}>
        <Text variant="label" color="primary" style={styles.linkText}>
          {label}
        </Text>
      </Link>
    </>
  );
}

const styles = StyleSheet.create({
  // Vertical padding (not minHeight) keeps the text centered next to the prompt and the target >= 44.
  link: { paddingVertical: (MIN_TOUCH - 24) / 2 },
  linkText: { fontSize: 16, lineHeight: 24, textDecorationLine: 'underline' },
});
