import { colors, type ColorName } from './colors';

/** WCAG 2.x relative luminance contrast of two `#RRGGBB` colors. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const ratio = (a: ColorName, b: ColorName) => contrast(colors[a], colors[b]);

describe('contrast of the token pairs in use', () => {
  it.each([
    ['onPrimarySoft', 'primarySoft'],
    ['onPrimarySoft', 'surfaceMuted'],
    ['onPrimarySoft', 'surface'],
    ['primary', 'surface'],
    ['primary', 'background'],
    ['muted', 'surfaceMuted'],
    ['onPrimary', 'error'],
    ['onPrimary', 'errorPressed'],
    ['error', 'errorSoft'],
    ['ok', 'successSoft'],
    ['muted', 'infoSoft'],
    ['muted', 'surface'],
    ['muted', 'background'],
    ['onPrimary', 'primary'],
    ['onPrimary', 'primaryPressed'],
    ['warning', 'warningSoft'],
    ['warning', 'surface'],
    ['warning', 'background'],
    ['statusNeutralStrong', 'statusNeutralSoft'],
    ['statusNeutralStrong', 'surface'],
    ['statusBrandStrong', 'statusBrandSoft'],
    ['statusBrandStrong', 'surface'],
    ['statusSuccessStrong', 'statusSuccessSoft'],
    ['statusSuccessStrong', 'surface'],
    ['text', 'warningSoft'],
    ['muted', 'warningSoft'],
    ['primary', 'surface'],
  ] as [ColorName, ColorName][])('text %s on %s reaches 4.5:1', (text, background) => {
    expect(ratio(text, background)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['surface', 'background'] as ColorName[])(
    'an input boundary reaches 3:1 on %s',
    (surface) => {
      expect(ratio('borderStrong', surface)).toBeGreaterThanOrEqual(3);
    },
  );

  it('keeps amber for warnings only: no accent tokens are left', () => {
    expect(Object.keys(colors)).not.toContain('accentSoft');
    expect(Object.keys(colors)).not.toContain('accentStrong');
  });

  it('keeps the brand teal', () => {
    expect(colors.primary).toBe('#0E7C86');
  });
});
