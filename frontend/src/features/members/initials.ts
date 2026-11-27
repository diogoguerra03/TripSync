/** Shown when a name gives nothing to draw. */
export const FALLBACK_INITIALS = '?';

// ASCII punctuation only: Unicode property escapes are not something every engine here has.
const LEADING_PUNCTUATION = /^[!-/:-@[-`{-~]+/;

/** The first character of a word as a whole code point (never half of a surrogate pair). */
const first = (word: string) => Array.from(word)[0] ?? '';

/** Up to two initials: of the first and the last word of a display name. */
export function initialsOf(name: string): string {
  const words = name
    .normalize('NFC')
    .split(/\s+/)
    .map((word) => word.replace(LEADING_PUNCTUATION, ''))
    .filter(Boolean);
  if (words.length === 0) return FALLBACK_INITIALS;
  const letters =
    words.length === 1 ? [first(words[0])] : [first(words[0]), first(words[words.length - 1])];
  // Upper-casing can lengthen a character (ß becomes SS): one character per word.
  return letters.map((letter) => first(letter.toUpperCase())).join('');
}
