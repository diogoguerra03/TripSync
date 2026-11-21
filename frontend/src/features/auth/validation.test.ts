import {
  getPasswordRequirements,
  isPasswordValid,
  normalizeDisplayName,
  validateDisplayName,
  validateEmail,
  validateLoginPassword,
  validateNewPassword,
} from './validation';

describe('validateEmail', () => {
  it('accepts normal addresses, trimming whitespace', () => {
    expect(validateEmail('  ana@example.com ')).toBeNull();
  });
  it.each(['', '   ', 'ana', 'ana@', '@example.com', 'ana@example', 'a na@example.com'])(
    'rejects %p',
    (v) => {
      expect(validateEmail(v)).not.toBeNull();
    },
  );
});

describe('passwords', () => {
  it('login only requires presence', () => {
    expect(validateLoginPassword('')).not.toBeNull();
    expect(validateLoginPassword('x')).toBeNull();
  });
  it('new password needs 8+ characters', () => {
    expect(validateNewPassword('Abcde12')).toBe('Use at least 8 characters.');
    expect(validateNewPassword('Abcdef12')).toBeNull();
  });
  it('new password has an upper bound in bytes', () => {
    const ok = `Aa1${'x'.repeat(69)}`;
    expect(ok).toHaveLength(72);
    expect(validateNewPassword(ok)).toBeNull();
    expect(validateNewPassword(`${ok}x`)).toMatch(/at most 72 bytes/);
    // 36 two-byte characters + Aa1 + padding exceed 72 bytes while under 72 characters.
    expect(validateNewPassword(`Aa1${'é'.repeat(36)}`)).toMatch(/at most 72 bytes/);
  });
});

describe('getPasswordRequirements', () => {
  const met = (pw: string) =>
    Object.fromEntries(getPasswordRequirements(pw).map((r) => [r.id, r.met]));

  it('checks the length boundary at 7/8 characters', () => {
    expect(met('Abcde12').length).toBe(false);
    expect(met('Abcdef12').length).toBe(true);
  });
  it('checks each character class independently', () => {
    expect(met('abcdefg1')).toMatchObject({ uppercase: false, lowercase: true, digit: true });
    expect(met('ABCDEFG1')).toMatchObject({ uppercase: true, lowercase: false, digit: true });
    expect(met('Abcdefgh')).toMatchObject({ uppercase: true, lowercase: true, digit: false });
  });
  it('uses ASCII classes only', () => {
    expect(met('Éé١٢٣٤٥٦٧')).toMatchObject({ uppercase: false, lowercase: false, digit: false });
  });
  it('does not require a symbol and counts spaces as characters', () => {
    expect(isPasswordValid('Abcdef12')).toBe(true);
    expect(isPasswordValid('Abc 1 2 ')).toBe(true);
  });
  it('lists the byte cap only once exceeded', () => {
    expect(getPasswordRequirements('Abcdef12')).toHaveLength(4);
    expect(getPasswordRequirements(`Aa1${'x'.repeat(70)}`)).toHaveLength(5);
  });

  it.each([
    ['', false],
    ['Abcde12', false],
    ['abcdefg1', false],
    ['ABCDEFG1', false],
    ['Abcdefgh', false],
    ['Abcdef12', true],
    ['Abcdef12!', true],
    ['  Abcdef1', true],
    [`Aa1${'x'.repeat(70)}`, false],
  ])('validateNewPassword agrees with isPasswordValid for %p', (pw, valid) => {
    expect(isPasswordValid(pw)).toBe(valid);
    expect(validateNewPassword(pw) === null).toBe(valid);
  });
});

describe('display name', () => {
  it('normalizes unicode spaces and trims', () => {
    expect(normalizeDisplayName('  Ana　Silva  ')).toBe('Ana Silva');
  });
  it('rejects blank names, including only unicode spaces', () => {
    expect(validateDisplayName('')).not.toBeNull();
    expect(validateDisplayName('  　 ')).not.toBeNull();
  });
  it('counts code points, not UTF-16 units', () => {
    expect(validateDisplayName('😀'.repeat(100))).toBeNull();
    expect(validateDisplayName('😀'.repeat(101))).not.toBeNull();
    expect(validateDisplayName('a'.repeat(100))).toBeNull();
    expect(validateDisplayName('a'.repeat(101))).not.toBeNull();
  });
});
