import { FALLBACK_INITIALS, initialsOf } from './initials';

describe('initialsOf', () => {
  it.each([
    ['Ana', 'A'],
    ['ana maria costa', 'AC'],
    ['  Bo   Li  ', 'BL'],
    ['Éloïse Šimek', 'ÉŠ'],
    // Decomposed input keeps its accent.
    ['Émile', 'É'],
    // A character outside the BMP is never cut in half.
    ['𝒜lice 🌍', '𝒜🌍'],
    ['李 小龙', '李小'],
    ['(Bo) Li', 'BL'],
    ['ß', 'S'],
  ])('%j gives %j', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });

  it.each(['', '   ', '...', '- _'])('falls back for %j', (name) => {
    expect(initialsOf(name)).toBe(FALLBACK_INITIALS);
  });

  it('stays two characters for a very long name', () => {
    expect(initialsOf(`${'Wolfeschlegel '.repeat(40)}Zed`)).toBe('WZ');
  });
});
