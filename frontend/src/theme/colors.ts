export const colors = {
  // Base
  background: '#F5F8FA',
  text: '#10222B',
  muted: '#5A6B75',

  // Surfaces
  surface: '#FFFFFF',
  surfaceMuted: '#EAF0F3',
  border: '#D9E2E8',
  /** The boundary of an input: 3:1 or more against the surfaces it sits on. */
  borderStrong: '#7B8D98',
  /** Behind dialogs. */
  scrim: 'rgba(16, 34, 43, 0.55)',

  // Brand: ocean teal
  primary: '#0E7C86',
  primaryPressed: '#0A5D66',
  primarySoft: '#DDF2F3',
  onPrimary: '#FFFFFF',
  /** Teal text on a soft teal (or muted) background, where `primary` falls short of 4.5:1. */
  onPrimarySoft: '#0A5D66',

  // Warning: amber, for what genuinely needs attention (over budget, a routing problem, a location
  // that will be removed). Never for a state that is merely normal (Owner, Pending, Planned...).
  warning: '#9A4A07',
  warningSoft: '#FFF0E0',
  warningBorder: '#E7B98A',

  // Status chips: a soft fill with a strong text color, each pair at 4.5:1 or more.
  statusNeutralSoft: '#EAF0F3',
  statusNeutralStrong: '#4F616B',
  statusBrandSoft: '#DDF2F3',
  statusBrandStrong: '#0A5D66',
  statusSuccessSoft: '#DCFCE7',
  statusSuccessStrong: '#166534',

  // Status
  ok: '#15803D',
  error: '#B91C1C',
  errorPressed: '#991B1B',

  // Tints of inline and floating feedback
  errorSoft: '#FEF2F2',
  errorBorder: '#FECACA',
  successSoft: '#F0FDF4',
  successBorder: '#BBF7D0',
  infoSoft: '#F8FAFC',
  infoBorder: '#E2E8F0',
} as const;

export type ColorName = keyof typeof colors;
