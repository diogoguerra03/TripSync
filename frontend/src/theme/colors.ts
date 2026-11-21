export const colors = {
  // Base
  background: '#F5F8FA',
  text: '#10222B',
  muted: '#5A6B75',

  // Surfaces
  surface: '#FFFFFF',
  surfaceMuted: '#EAF0F3',
  border: '#D9E2E8',

  // Brand: ocean teal
  primary: '#0E7C86',
  primaryPressed: '#0A5D66',
  primarySoft: '#DDF2F3',
  onPrimary: '#FFFFFF',

  // Warm accent: sunset
  accentSoft: '#FFF0E0',
  accentStrong: '#9A4A07',

  // Status
  ok: '#15803D',
  error: '#B91C1C',
} as const;

export type ColorName = keyof typeof colors;
