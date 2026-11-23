import type { CreateTripInput, TripDto } from '@/api/trips';

import { buildUpdate, tripToFormInitial } from './buildUpdate';

const trip: Pick<
  TripDto,
  'name' | 'destinationCity' | 'destinationCountry' | 'startDate' | 'endDate' | 'description'
> = {
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
  description: 'Pasteis de nata',
};

/** What validateTripForm returns for an untouched form. */
const same: CreateTripInput = {
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
  description: 'Pasteis de nata',
};

describe('buildUpdate', () => {
  it('is null when nothing changed (no request)', () => {
    expect(buildUpdate(trip, same)).toBeNull();
  });

  it('sends only the modified fields', () => {
    expect(buildUpdate(trip, { ...same, name: 'Lisbon in spring' })).toEqual({
      name: 'Lisbon in spring',
    });
    expect(
      buildUpdate(trip, { ...same, destinationCity: 'Porto', destinationCountry: 'ES' }),
    ).toEqual({
      destinationCity: 'Porto',
      destinationCountry: 'ES',
    });
  });

  it('sends both dates when only the start date changed', () => {
    expect(buildUpdate(trip, { ...same, startDate: '2027-03-10' })).toEqual({
      startDate: '2027-03-10',
      endDate: '2027-03-18',
    });
  });

  it('sends both dates when only the end date changed', () => {
    expect(buildUpdate(trip, { ...same, endDate: '2027-03-20' })).toEqual({
      startDate: '2027-03-12',
      endDate: '2027-03-20',
    });
  });

  it('sends description: null when the description was cleared', () => {
    const { description: _cleared, ...cleared } = same;
    expect(buildUpdate(trip, cleared)).toEqual({ description: null });
  });

  it('sends a new description, and leaves an absent one that stays absent alone', () => {
    expect(buildUpdate(trip, { ...same, description: 'Changed' })).toEqual({
      description: 'Changed',
    });
    const noDescription = { ...trip, description: null };
    const { description: _none, ...value } = same;
    expect(buildUpdate(noDescription, value)).toBeNull();
    expect(buildUpdate(noDescription, same)).toEqual({ description: 'Pasteis de nata' });
  });

  it('compares after normalising: stored whitespace and country case are not changes', () => {
    expect(
      buildUpdate({ ...trip, name: ' Spring in Lisbon ', destinationCountry: 'pt' }, same),
    ).toBeNull();
    expect(buildUpdate({ ...trip, description: 'Pasteis de nata\r\n' }, same)).toBeNull();
  });

  it('never sends null for anything but the description', () => {
    const update = buildUpdate(trip, {
      ...same,
      name: 'A',
      startDate: '2027-04-01',
      endDate: '2027-04-02',
    });
    expect(Object.entries(update ?? {}).filter(([, v]) => v === null)).toEqual([]);
  });
});

describe('tripToFormInitial', () => {
  it('prefills text, the country name with its code, and an empty description for null', () => {
    expect(tripToFormInitial({ ...trip, description: null })).toEqual({
      text: {
        name: 'Spring in Lisbon',
        destinationCity: 'Lisbon',
        startDate: '2027-03-12',
        endDate: '2027-03-18',
        description: '',
      },
      country: { text: 'Portugal', code: 'PT' },
    });
  });

  it('leaves the code unset for a country the list does not know', () => {
    expect(tripToFormInitial({ ...trip, destinationCountry: 'ZZ' }).country).toEqual({
      text: 'ZZ',
      code: null,
    });
  });
});
