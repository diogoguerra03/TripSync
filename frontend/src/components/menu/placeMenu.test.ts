import { isOutOfView, MENU_GAP, MENU_MARGIN, placeMenu, type Rect } from './placeMenu';

const phone = { width: 360, height: 700, insets: { top: 40, bottom: 30, left: 0, right: 0 } };
const size = { width: 208, height: 150 };
const at = (x: number, y: number, width = 80, height = 24): Rect => ({ x, y, width, height });

describe('placeMenu', () => {
  it('opens just below the trigger, left edges aligned', () => {
    expect(placeMenu(at(100, 200), size, phone, 'start')).toMatchObject({
      left: 100,
      top: 224 + MENU_GAP,
      width: 208,
      side: 'below',
    });
    expect(MENU_GAP).toBeGreaterThanOrEqual(4);
    expect(MENU_GAP).toBeLessThanOrEqual(8);
  });

  it('aligns the right edges for `end`', () => {
    const place = placeMenu(at(300, 200, 44, 44), size, phone, 'end');
    expect(place.left + place.width).toBe(344);
    expect(place.top).toBe(244 + MENU_GAP);
  });

  it('is pushed back inside the left and right edges', () => {
    expect(placeMenu(at(300, 200), size, phone, 'start').left).toBe(360 - MENU_MARGIN - 208);
    expect(placeMenu(at(10, 200, 44), size, phone, 'end').left).toBe(MENU_MARGIN);
  });

  it('respects side insets (landscape notch)', () => {
    const landscape = {
      width: 700,
      height: 360,
      insets: { top: 0, bottom: 0, left: 44, right: 34 },
    };
    expect(placeMenu(at(0, 50), size, landscape, 'start').left).toBe(44 + MENU_MARGIN);
    expect(placeMenu(at(690, 50), size, landscape, 'start').left).toBe(
      700 - 34 - MENU_MARGIN - 208,
    );
  });

  it('opens above when there is no room below, ending just above the trigger', () => {
    const place = placeMenu(at(100, 600), size, phone, 'start');
    expect(place.side).toBe('above');
    expect(place.top).toBe(600 - MENU_GAP - 150);
  });

  it('counts the bottom inset as taken', () => {
    // 150 high would end at 676: inside the window, but under the navigation bar.
    expect(placeMenu(at(100, 496), size, phone, 'start').side).toBe('above');
    expect(placeMenu(at(100, 478), size, phone, 'start').side).toBe('below');
  });

  it.each([
    ['below', 150, 'below'],
    ['above', 450, 'above'],
  ])('takes the roomier side and shortens when it fits neither (%s)', (_name, y, side) => {
    const place = placeMenu(at(100, y), { width: 208, height: 900 }, phone, 'start');
    expect(place.side).toBe(side);
    expect(place.top).toBeGreaterThanOrEqual(40 + MENU_MARGIN);
    expect(place.top + place.maxHeight).toBeLessThanOrEqual(700 - 30 - MENU_MARGIN);
  });

  it('stays inside the window when the trigger is partly off it', () => {
    expect(placeMenu(at(100, -10), size, phone, 'start').top).toBe(40 + MENU_MARGIN);
    expect(placeMenu(at(100, 695), size, phone, 'start').top).toBe(700 - 30 - MENU_MARGIN - 150);
  });

  it('never gets wider than the window', () => {
    const narrow = { ...phone, width: 180 };
    expect(placeMenu(at(100, 200), size, narrow, 'start')).toMatchObject({
      left: MENU_MARGIN,
      width: 180 - 2 * MENU_MARGIN,
    });
  });
});

it('knows when the trigger has left the window', () => {
  expect(isOutOfView(at(0, -30), phone)).toBe(true);
  expect(isOutOfView(at(0, 700), phone)).toBe(true);
  expect(isOutOfView(at(0, -10), phone)).toBe(false);
  expect(isOutOfView(at(0, 690), phone)).toBe(false);
  // Never measured: says nothing.
  expect(isOutOfView(at(0, 0, 0, 0), phone)).toBe(false);
});
