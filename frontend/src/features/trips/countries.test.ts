import {
  COUNTRIES,
  countryName,
  findCountryByName,
  isKnownCountryCode,
  searchCountries,
} from './countries';

describe('COUNTRIES', () => {
  it('has unique uppercase two-letter codes, 249 ISO entries plus Kosovo', () => {
    const codes = COUNTRIES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true);
    expect(codes).toHaveLength(250);
    expect(codes).toContain('XK');
    expect(COUNTRIES.find((c) => c.code === 'XK')?.name).toBe('Kosovo');
  });

  it('has unique, non-empty names', () => {
    const names = COUNTRIES.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.trim() === n && n.length > 1)).toBe(true);
  });

  it('does not contain codes the backend rejects', () => {
    for (const code of ['UK', 'EU', 'AN', 'UN', 'ZZ']) expect(isKnownCountryCode(code)).toBe(false);
  });
});

describe('countryName', () => {
  it('maps a code to its English name and falls back to the code', () => {
    expect(countryName('PT')).toBe('Portugal');
    expect(countryName('pt')).toBe('Portugal');
    expect(countryName('XK')).toBe('Kosovo');
    expect(countryName('QQ')).toBe('QQ');
  });
});

describe('searchCountries', () => {
  const names = (q: string, limit?: number) => searchCountries(q, limit).map((c) => c.name);

  it('ranks names that start with the query before other matches', () => {
    const result = names('ind', 10);
    expect(result[0]).toBe('India');
    expect(result[1]).toBe('Indonesia');
    // "British Indian Ocean Territory" only has it at the start of a later word.
    expect(result).toContain('British Indian Ocean Territory');
    expect(result.indexOf('British Indian Ocean Territory')).toBeGreaterThan(1);
  });

  it('ranks a name start, then a word start, then a mid-word match', () => {
    expect(names('guinea', 10)).toEqual([
      'Guinea',
      'Guinea-Bissau',
      'Equatorial Guinea',
      'Papua New Guinea',
    ]);
    // "land" starts no name and no word, so the matches are all mid-word and alphabetical.
    const mid = names('land', 100);
    expect(mid).toContain('Iceland');
    expect(mid).toEqual([...mid].sort((a, b) => a.localeCompare(b, 'en')));
  });

  it('ignores case and accents in both directions', () => {
    expect(names('PORTUGAL')).toEqual(['Portugal']);
    expect(names('reunion')).toContain('Réunion');
    expect(names('curacao')).toContain('Curaçao');
    expect(names('aland')[0]).toBe('Åland Islands');
  });

  it("finds Côte d'Ivoire however it is typed", () => {
    for (const q of ["Cote d'Ivoire", 'Côte d’Ivoire', 'cote divoire', 'cote d']) {
      expect(names(q)[0]).toBe('Côte d’Ivoire');
    }
  });

  it('finds Türkiye without the dots', () => {
    expect(names('Turkiye')).toEqual(['Türkiye']);
    expect(names('türkiye')).toEqual(['Türkiye']);
  });

  it('finds Kosovo, and a two-letter query that is a code', () => {
    expect(names('kos')).toEqual(['Kosovo']);
    expect(names('xk')).toEqual(['Kosovo']);
  });

  it('returns nothing for no match or an empty query, and honours the limit', () => {
    expect(searchCountries('zzzz')).toEqual([]);
    expect(searchCountries('   ')).toEqual([]);
    expect(searchCountries('a', 6)).toHaveLength(6);
    expect(searchCountries('a', 2)).toHaveLength(2);
  });
});

describe('findCountryByName', () => {
  it('matches only a complete name', () => {
    expect(findCountryByName('portugal')?.code).toBe('PT');
    expect(findCountryByName(' Cote d’Ivoire ')?.code).toBe('CI');
    expect(findCountryByName('Portuga')).toBeUndefined();
    expect(findCountryByName('')).toBeUndefined();
  });
});
