import { columnsFor } from './TripGrid';

// MIN_CARD_WIDTH = 280, GAP = 16: two columns need 576, three need 872.
describe('columnsFor', () => {
  it('uses one column when narrow', () => {
    expect(columnsFor(0)).toBe(1);
    expect(columnsFor(1)).toBe(1);
    expect(columnsFor(320)).toBe(1);
    expect(columnsFor(390)).toBe(1);
  });

  it('switches to two columns exactly at 2 cards + 1 gap', () => {
    expect(columnsFor(575)).toBe(1);
    expect(columnsFor(576)).toBe(2);
    expect(columnsFor(871)).toBe(2);
  });

  it('switches to three columns exactly at 3 cards + 2 gaps', () => {
    expect(columnsFor(872)).toBe(3);
    expect(columnsFor(1200)).toBe(3);
    expect(columnsFor(5000)).toBe(3);
  });
});
