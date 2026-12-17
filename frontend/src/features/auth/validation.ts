export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72; // bcrypt, used by Supabase, ignores anything beyond 72 bytes
export const DISPLAY_NAME_MAX = 100;
const EMAIL_MAX = 254;

/** Returns an error message, or null when the value is acceptable. */
export type FieldCheck = string | null;

export function normalizeEmail(raw: string): string {
  return raw.trim();
}

export function validateEmail(raw: string): FieldCheck {
  const email = normalizeEmail(raw);
  if (!email) return 'Enter your email address.';
  if (email.length > EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'Enter a valid email address.';
  }
  return null;
}

/** Login only checks presence: the real rules apply when the password is chosen. */
export function validateLoginPassword(password: string): FieldCheck {
  return password ? null : 'Enter your password.';
}

export type PasswordRequirement = { id: string; label: string; met: boolean };

const PASSWORD_TOO_LONG_MESSAGE = `Use at most ${PASSWORD_MAX_LENGTH} bytes (about ${PASSWORD_MAX_LENGTH} characters).`;

function passwordTooLong(password: string): boolean {
  return new TextEncoder().encode(password).length > PASSWORD_MAX_LENGTH;
}

/**
 * Single source of truth for the password rules: the live checklist and the submit validation both
 * use it. Length is counted like before (string .length, UTF-16 units) and character classes are
 * ASCII only (A-Z, a-z, 0-9). No symbol is required. The 72-byte cap is only listed once exceeded.
 */
export function getPasswordRequirements(password: string): PasswordRequirement[] {
  const rules: PasswordRequirement[] = [
    {
      id: 'length',
      label: `At least ${PASSWORD_MIN_LENGTH} characters`,
      met: password.length >= PASSWORD_MIN_LENGTH,
    },
    { id: 'uppercase', label: 'One uppercase letter (A-Z)', met: /[A-Z]/.test(password) },
    { id: 'lowercase', label: 'One lowercase letter (a-z)', met: /[a-z]/.test(password) },
    { id: 'digit', label: 'One number (0-9)', met: /[0-9]/.test(password) },
  ];
  if (passwordTooLong(password)) {
    rules.push({ id: 'max', label: `At most ${PASSWORD_MAX_LENGTH} bytes`, met: false });
  }
  return rules;
}

export function isPasswordValid(password: string): boolean {
  return getPasswordRequirements(password).every((r) => r.met);
}

export function validateNewPassword(password: string): FieldCheck {
  const rules = getPasswordRequirements(password);
  if (rules.every((r) => r.met)) return null;
  if (rules.some((r) => r.id === 'max')) return PASSWORD_TOO_LONG_MESSAGE;
  if (!rules[0].met) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  return 'Your password does not meet all the requirements.';
}

export const PASSWORD_MISMATCH_MESSAGE = 'The passwords do not match.';
export const CONFIRM_REQUIRED_MESSAGE = 'Confirm your password.';

/**
 * The confirmation must be present and identical to the password (compared as typed: no trimming,
 * the password itself is sent exactly as typed). It is only ever compared here, never sent.
 */
export function validateConfirmPassword(password: string, confirm: string): FieldCheck {
  if (!confirm) return CONFIRM_REQUIRED_MESSAGE;
  return confirm === password ? null : PASSWORD_MISMATCH_MESSAGE;
}

/**
 * Mirrors the backend rule: Unicode space separators become plain spaces, the ends are trimmed,
 * and the result must be 1..100 code points. The server stays the authority on the finer rules
 * (invisible characters, joiners, ...) and its message is shown if it rejects a name.
 */
export function normalizeDisplayName(raw: string): string {
  return raw.replace(/\p{Zs}/gu, ' ').trim();
}

export function validateDisplayName(raw: string): FieldCheck {
  const name = normalizeDisplayName(raw);
  if (!name) return 'Enter your name.';
  if (Array.from(name).length > DISPLAY_NAME_MAX) {
    return `Use at most ${DISPLAY_NAME_MAX} characters.`;
  }
  return null;
}
