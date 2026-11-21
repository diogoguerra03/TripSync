import {
  mapServerFieldErrors,
  validateDate,
  validateDateRange,
  validateTripForm,
  type TripFormValues,
} from './validation';

const valid: TripFormValues = {
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
  description: '',
};
const check = (patch: Partial<TripFormValues>) => validateTripForm({ ...valid, ...patch });

describe('validateTripForm', () => {
  it('accepts a valid form and builds the request body without an empty description', () => {
    const { errors, value } = check({});
    expect(errors).toEqual({});
    expect(value).toEqual({
      name: 'Spring in Lisbon',
      destinationCity: 'Lisbon',
      destinationCountry: 'PT',
      startDate: '2027-03-12',
      endDate: '2027-03-18',
    });
    expect(value).not.toHaveProperty('description');
  });

  it('reports every required field at once and builds nothing', () => {
    const { errors, value } = validateTripForm({
      name: '  ',
      destinationCity: '',
      destinationCountry: null,
      startDate: '',
      endDate: '',
      description: '',
    });
    expect(value).toBeUndefined();
    expect(errors).toEqual({
      name: 'Enter a trip name.',
      destinationCity: 'Enter a destination city.',
      destinationCountry: 'Choose a country from the list.',
      startDate: 'Enter a start date (YYYY-MM-DD).',
      endDate: 'Enter an end date (YYYY-MM-DD).',
    });
  });

  it('normalises text like the server: Unicode spaces become spaces, the ends are trimmed', () => {
    const { value } = check({
      name: ' 　 Spring in Lisbon  ',
      destinationCity: '  Lisbon ',
    });
    expect(value?.name).toBe('Spring in Lisbon');
    expect(value?.destinationCity).toBe('Lisbon');
  });

  it('does not alter anything else (inner spacing and case stay as typed)', () => {
    const { value } = check({ name: 'a  B  c' });
    expect(value?.name).toBe('a  B  c');
  });

  it('counts code points: 100 pass, 101 fail, an emoji is one', () => {
    expect(check({ name: 'a'.repeat(100) }).errors.name).toBeUndefined();
    expect(check({ name: 'a'.repeat(101) }).errors.name).toBe('Use at most 100 characters.');
    expect(check({ name: '😀'.repeat(100) }).errors.name).toBeUndefined();
    expect(check({ name: '😀'.repeat(101) }).errors.name).toBe('Use at most 100 characters.');
    expect(check({ destinationCity: 'b'.repeat(101) }).errors.destinationCity).toBe(
      'Use at most 100 characters.',
    );
  });

  it('rejects control and invisible characters and text without a visible character', () => {
    const message = 'Remove characters that are not allowed.';
    expect(check({ name: 'Trip\tname' }).errors.name).toBe(message);
    expect(check({ name: 'Trip\nname' }).errors.name).toBe(message);
    expect(check({ name: 'Trip​name' }).errors.name).toBe(message);
    expect(check({ destinationCity: 'Li\u0000sbon' }).errors.destinationCity).toBe(message);
    expect(check({ name: '   ' }).errors.name).toBe('Enter a trip name.');
  });

  it('requires a resolved, known country code', () => {
    expect(check({ destinationCountry: null }).errors.destinationCountry).toBe(
      'Choose a country from the list.',
    );
    expect(check({ destinationCountry: 'ZZ' }).errors.destinationCountry).toBe(
      'Choose a country from the list.',
    );
    expect(check({ destinationCountry: 'XK' }).errors.destinationCountry).toBeUndefined();
  });

  describe('description', () => {
    it('is optional, trimmed, and keeps newlines (CRLF becomes LF)', () => {
      expect(check({ description: '   ' }).value).not.toHaveProperty('description');
      expect(check({ description: ' Hello\r\nworld ' }).value?.description).toBe('Hello\nworld');
    });

    it('counts code points: 2000 pass, 2001 fail', () => {
      expect(check({ description: 'a'.repeat(2000) }).errors.description).toBeUndefined();
      expect(check({ description: 'a'.repeat(2001) }).errors.description).toBe(
        'Use at most 2000 characters.',
      );
      expect(check({ description: '😀'.repeat(2000) }).errors.description).toBeUndefined();
      expect(check({ description: '😀'.repeat(2001) }).errors.description).toBe(
        'Use at most 2000 characters.',
      );
    });

    it('allows newline and tab but no other control character', () => {
      expect(check({ description: 'a\n\tb' }).errors.description).toBeUndefined();
      expect(check({ description: 'a\u0007b' }).errors.description).toBe(
        'Remove characters that are not allowed.',
      );
    });
  });
});

describe('dates', () => {
  it('requires strict YYYY-MM-DD and an existing date', () => {
    expect(validateDate('', 'start')).toBe('Enter a start date (YYYY-MM-DD).');
    expect(validateDate('', 'end')).toBe('Enter an end date (YYYY-MM-DD).');
    expect(validateDate('2027-3-5', 'start')).toBe('Use the format YYYY-MM-DD.');
    expect(validateDate('12/03/2027', 'start')).toBe('Use the format YYYY-MM-DD.');
    expect(validateDate('2027-02-29', 'start')).toBe('That date does not exist.');
    expect(validateDate('2027-04-31', 'start')).toBe('That date does not exist.');
    expect(validateDate('2027-13-01', 'start')).toBe('That date does not exist.');
    expect(validateDate('2028-02-29', 'start')).toBeNull();
  });

  it('allows the years 2000 to 2100 only', () => {
    const message = 'Use a year between 2000 and 2100.';
    expect(validateDate('1999-12-31', 'start')).toBe(message);
    expect(validateDate('2000-01-01', 'start')).toBeNull();
    expect(validateDate('2100-12-31', 'start')).toBeNull();
    expect(validateDate('2101-01-01', 'start')).toBe(message);
  });

  it('allows past dates', () => {
    expect(check({ startDate: '2001-05-01', endDate: '2001-05-04' }).errors).toEqual({});
  });

  it('rejects an end before the start, on the end date; equal dates are fine', () => {
    expect(validateDateRange('2027-03-12', '2027-03-11')).toBe(
      'The end date cannot be before the start date.',
    );
    expect(check({ startDate: '2027-03-12', endDate: '2027-03-11' }).errors).toEqual({
      endDate: 'The end date cannot be before the start date.',
    });
    expect(check({ startDate: '2027-03-12', endDate: '2027-03-12' }).errors).toEqual({});
  });

  it('allows end - start of 365 days and rejects 366', () => {
    expect(check({ startDate: '2027-01-01', endDate: '2028-01-01' }).errors).toEqual({});
    expect(check({ startDate: '2027-01-01', endDate: '2028-01-02' }).errors.endDate).toBe(
      'The end date must be within 365 days of the start date.',
    );
    // 2028 is a leap year: 2028-01-01 + 365 days is 2028-12-31.
    expect(check({ startDate: '2028-01-01', endDate: '2028-12-31' }).errors).toEqual({});
    expect(check({ startDate: '2028-01-01', endDate: '2029-01-01' }).errors.endDate).toBeDefined();
  });

  it('does not report a range problem when a date is invalid on its own', () => {
    expect(check({ startDate: '2027-02-30', endDate: '2027-01-01' }).errors).toEqual({
      startDate: 'That date does not exist.',
    });
  });
});

describe('mapServerFieldErrors', () => {
  it('prefixes the field label and files the message under the field', () => {
    const fieldErrors = [
      { field: 'name', message: 'must not be blank' },
      { field: 'endDate', message: 'must not be before startDate' },
      { field: 'destinationCountry', message: 'must be a valid ISO 3166-1 alpha-2 country code' },
    ];
    expect(mapServerFieldErrors(fieldErrors)).toEqual({
      errors: {
        name: 'Trip name must not be blank.',
        endDate: 'End date must not be before startDate.',
        destinationCountry: 'Destination country must be a valid ISO 3166-1 alpha-2 country code.',
      },
      other: [],
    });
  });

  it('returns unknown fields separately and keeps the first message per field', () => {
    const result = mapServerFieldErrors([
      { field: 'name', message: 'first' },
      { field: 'name', message: 'second' },
      { field: 'owner', message: 'is not allowed' },
    ]);
    expect(result.errors).toEqual({ name: 'Trip name first.' });
    expect(result.other).toEqual(['Is not allowed.']);
  });
});
