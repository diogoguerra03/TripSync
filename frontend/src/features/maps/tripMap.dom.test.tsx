/** The web map in a DOM, against a stand-in for MapLibre: no WebGL and no network. */
import { act, StrictMode } from 'react';

import { click, mount, unmount } from '@/test/dom';

import type { MapEntry, MapPlace } from './markers';
import { MAP_MESSAGES, NO_PLACES_MESSAGE, TripMap } from './TripMap.web';
import type { TripMapProps } from './types';

// Not imported: nothing may load the renderer before the component asks for it.
const LOAD_TIMEOUT_MS = 20_000;

type FakeMap = {
  options: Record<string, unknown> & { container: HTMLElement };
  emit: (event: string) => void;
  remove: jest.Mock;
  jumpTo: jest.Mock;
  fitBounds: jest.Mock;
  easeTo: jest.Mock;
  project: jest.Mock;
  moveTo: (lng: number, lat: number, zoom: number) => void;
  attributes: Record<string, string>;
  sources: Map<string, { data: { features: object[] }; setData: jest.Mock }>;
  addSource: jest.Mock;
  addLayer: jest.Mock;
  loseContext: () => void;
  restoreContext: () => void;
};

const mockMaps: FakeMap[] = [];
const mockLibrary = { refuses: false, breaks: false, workerUrl: '' };

// MapLibre is published as ES modules only, which Jest does not resolve: the stand-in is virtual.
jest.mock(
  'maplibre-gl',
  () => {
    class FakeMapLibre {
      handlers: Record<string, ((event?: unknown) => void)[]> = {};
      attributes: Record<string, string> = {};
      center = { lng: 0, lat: 0 };
      zoom = 1;
      remove = jest.fn(() => this.options.container.replaceChildren());
      jumpTo = jest.fn((to: { center: [number, number]; zoom: number }) => {
        this.center = { lng: to.center[0], lat: to.center[1] };
        this.zoom = to.zoom;
        this.emit('moveend');
      });
      // Like MapLibre without an animation: the camera has moved by the time it returns.
      fitBounds = jest.fn((box: [[number, number], [number, number]]) => {
        if (mockLibrary.breaks) throw new Error('broken');
        this.moveTo((box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2, 11);
      });
      moveTo(lng: number, lat: number, zoom: number) {
        this.center = { lng, lat };
        this.zoom = zoom;
        this.emit('moveend');
      }
      easeTo = jest.fn();
      sources = new Map<string, { data: unknown; setData: jest.Mock }>();
      addSource = jest.fn((id: string, source: { data: unknown }) => {
        // MapLibre refuses a source it already has.
        if (this.sources.has(id)) throw new Error(`There is already a source "${id}"`);
        const held = {
          data: source.data,
          setData: jest.fn((data: unknown) => {
            held.data = data;
          }),
        };
        this.sources.set(id, held);
      });
      addLayer = jest.fn();
      getSource = (id: string) => this.sources.get(id);
      // As MapLibre restores a context: the whole style back, our source in it, then `style.load`.
      lost = new Map<string, { data: unknown; setData: jest.Mock }>();
      loseContext() {
        this.lost = this.sources;
        this.sources = new Map();
        this.emit('webglcontextlost');
      }
      restoreContext() {
        this.sources = this.lost;
        this.emit('webglcontextrestored');
        this.emit('style.load');
      }
      project = jest.fn(() => ({ x: 10, y: 10 }));
      addControl = jest.fn();
      touchZoomRotate = { disableRotation: () => {} };
      keyboard = { disableRotation: () => {} };
      options: { container: HTMLElement };
      constructor(options: { container: HTMLElement }) {
        this.options = options;
        if (mockLibrary.refuses) throw new Error('Failed to initialize WebGL');
        mockMaps.push(this as unknown as FakeMap);
      }
      on(event: string, handler: (e?: unknown) => void) {
        (this.handlers[event] ??= []).push(handler);
      }
      emit(event: string) {
        this.handlers[event]?.forEach((h) => h({}));
      }
      getCenter = () => this.center;
      getZoom = () => this.zoom;
      getContainer = () => this.options.container;
      getCanvas = () => ({
        setAttribute: (name: string, value: string) => {
          this.attributes[name] = value;
        },
      });
    }
    class FakeMarker {
      options: { element: HTMLElement };
      constructor(options: { element: HTMLElement }) {
        this.options = options;
      }
      setLngLat(value: [number, number]) {
        this.options.element.dataset.lnglat = value.join(',');
        return this;
      }
      addTo(map: FakeMapLibre) {
        map.options.container.appendChild(this.options.element);
        return this;
      }
      remove() {
        this.options.element.remove();
      }
      getElement = () => this.options.element;
    }
    return {
      Map: FakeMapLibre,
      Marker: FakeMarker,
      NavigationControl: class {},
      setWorkerUrl: (url: string) => {
        mockLibrary.workerUrl = url;
      },
      getVersion: () => '9.9.9',
    };
  },
  { virtual: true },
);
jest.mock('@/components/Icon', () => ({ Icon: () => null }));
/** How the renderer's chunk arrives: asked for `mockChunk.asked` times, failing while told to. */
const mockChunk = { asked: 0, fails: false };
jest.mock('./loadCanvas', () => ({
  loadCanvas: () => {
    mockChunk.asked += 1;
    return mockChunk.fails
      ? Promise.reject(new Error('chunk'))
      : Promise.resolve().then(() => jest.requireActual('./MapLibreCanvas'));
  },
}));

/** jsdom has no layout: the size of every element, and when it is said to change. */
let size = { width: 600, height: 400 };
const observers = new Set<() => void>();
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => size.width,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => size.height,
  });
  globalThis.ResizeObserver = class {
    callback: () => void;
    constructor(callback: () => void) {
      this.callback = callback;
    }
    observe() {
      observers.add(this.callback);
    }
    unobserve() {}
    disconnect() {
      observers.delete(this.callback);
    }
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  jest.useFakeTimers();
  mockMaps.length = 0;
  mockLibrary.refuses = false;
  mockLibrary.breaks = false;
  mockChunk.asked = 0;
  mockChunk.fails = false;
  size = { width: 600, height: 400 };
});
afterEach(async () => {
  await unmount();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const settle = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(1);
  });
const resize = (width: number, height: number) =>
  act(async () => {
    size = { width, height };
    observers.forEach((o) => o());
  });
const emit = (event: string, map = live()) => act(async () => map.emit(event));
const live = () => mockMaps[mockMaps.length - 1];

const entry = (activityId: string, number: number, over: Partial<MapEntry> = {}): MapEntry => ({
  activityId,
  number,
  title: `Title ${activityId}`,
  locationName: null,
  date: '2099-03-12',
  when: 'day',
  completed: false,
  latitude: number,
  longitude: -number,
  ...over,
});
const placeOf = (...entries: MapEntry[]): MapPlace => ({
  key: entries[0].activityId,
  latitude: entries[0].latitude,
  longitude: entries[0].longitude,
  entries,
});
const one = placeOf(entry('a', 1));
const two = placeOf(entry('b', 2, { completed: true }));
const shared = placeOf(entry('c', 3), entry('d', 4, { when: 'unscheduled' }));

const onPressPlace = jest.fn();
const props = (over: Partial<TripMapProps> = {}): TripMapProps => ({
  places: [one, two],
  selectedId: null,
  selectionRequest: 0,
  height: 300,
  onPressPlace,
  fitKey: 'day:1',
  label: 'Map of the day',
  visible: true,
  ...over,
});
const show = async (over: Partial<TripMapProps> = {}) => {
  const view = await mount(<TripMap {...props(over)} />);
  await settle();
  return {
    set: async (next: Partial<TripMapProps>) => {
      await view.rerender(<TripMap {...props(next)} />);
      await settle();
    },
  };
};
const markers = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-place]')];
const text = () => document.body.textContent ?? '';
const reload = () =>
  [...document.querySelectorAll<HTMLElement>('[role="button"], button')].find(
    (b) => b.textContent === 'Reload map',
  );

it('makes no map, and loads none, while there is nothing to put on it', async () => {
  const view = await show({ places: [] });
  expect(mockMaps).toHaveLength(0);
  expect(text()).toContain(NO_PLACES_MESSAGE);
  expect(mockChunk.asked).toBe(0);
  // The renderer sets the worker when it is loaded: it has not been.
  expect(mockLibrary.workerUrl).toBe('');

  await view.set({ places: [one] });
  expect(mockMaps).toHaveLength(1);
});

it('makes one map with the style, the credits written out and the page left scrollable', async () => {
  await show();
  expect(mockMaps).toHaveLength(1);
  expect(live().options).toMatchObject({
    style: 'https://tiles.openfreemap.org/styles/positron',
    attributionControl: { compact: false },
    cooperativeGestures: true,
    dragRotate: false,
    locale: { 'Map.Title': 'Map of the day' },
    center: [-1, 1],
  });
  expect(mockLibrary.workerUrl).toBe('/maplibre-gl/maplibre-gl-worker-9.9.9.mjs');
  expect(text()).toContain(MAP_MESSAGES.loading);
  await emit('load');
  expect(text()).not.toContain(MAP_MESSAGES.loading);
});

it('draws named buttons with longitude first, and text as text', async () => {
  const sneaky = placeOf(entry('x', 5, { title: '<img src=x onerror=alert(1)>' }));
  await show({ places: [one, two, shared, sneaky] });
  expect(markers().map((m) => [m.textContent, m.getAttribute('aria-label')])).toEqual([
    ['1', '1. Title a'],
    ['2', '2. Title b, completed'],
    ['×2', '2 activities here: 3. Title c; 4. Title d, unscheduled'],
    ['5', '5. <img src=x onerror=alert(1)>'],
  ]);
  expect(document.querySelector('img')).toBeNull();
  expect(markers()[0].dataset.lnglat).toBe('-1,1');
  await click(markers()[2]);
  expect(onPressPlace).toHaveBeenLastCalledWith('c');
});

it('updates markers and selection on the same map, keeping the elements that stay', async () => {
  const view = await show({ places: [one, shared] });
  const [first] = markers();

  await view.set({ places: [one, shared], selectedId: 'd' });
  expect(markers().map((m) => m.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
  expect(markers()[1].textContent).toBe('4');

  await view.set({ places: [one, two], selectedId: 'a' });
  expect(markers()[0]).toBe(first);
  expect(markers().map((m) => m.textContent)).toEqual(['1', '2']);
  expect(first.getAttribute('aria-pressed')).toBe('true');
  expect(mockMaps).toHaveLength(1);
});

it('moves to a selection only when it is out of view', async () => {
  const view = await show();
  await view.set({ selectedId: 'a' });
  expect(live().easeTo).not.toHaveBeenCalled();

  live().project.mockReturnValue({ x: 900, y: 10 });
  await view.set({ selectedId: 'b' });
  expect(live().easeTo).toHaveBeenCalledWith({ center: [-2, 2] });
});

it('brings the same selection into view again when it is chosen again', async () => {
  const view = await show();
  await view.set({ selectedId: 'a', selectionRequest: 1 });
  live().project.mockReturnValue({ x: 10, y: -5 });
  await view.set({ selectedId: 'a', selectionRequest: 1 });
  expect(live().easeTo).not.toHaveBeenCalled();
  await view.set({ selectedId: 'a', selectionRequest: 2 });
  expect(live().easeTo).toHaveBeenCalledTimes(1);
});

it('pans to the copy of the world that is being looked at', async () => {
  const view = await show();
  await act(async () => live().moveTo(359, 0, 5));
  live().project.mockReturnValue({ x: -50, y: 10 });
  await view.set({ selectedId: 'a' });
  expect(live().easeTo).toHaveBeenCalledWith({ center: [359, 1] });
});

it('calls the newest handler from a marker that stayed', async () => {
  const view = await show();
  const newer = jest.fn();
  onPressPlace.mockClear();
  await view.set({ onPressPlace: newer });
  await click(markers()[0]);
  expect(newer).toHaveBeenCalledWith('a');
  expect(onPressPlace).not.toHaveBeenCalled();
});

it('leaves less room around the places on a small map', async () => {
  size = { width: 240, height: 180 };
  await show();
  expect(live().fitBounds.mock.calls[0][1]).toMatchObject({ padding: 30 });
});

it('frames the places once per fit key and leaves the camera alone otherwise', async () => {
  const view = await show();
  expect(live().fitBounds).toHaveBeenCalledTimes(1);
  expect(live().fitBounds.mock.calls[0]).toEqual([
    [
      [-2, 1],
      [-1, 2],
    ],
    expect.objectContaining({ maxZoom: 15 }),
  ]);

  await view.set({ places: [one, two, shared], selectedId: 'a' });
  expect(live().fitBounds).toHaveBeenCalledTimes(1);

  await view.set({ fitKey: 'day:2' });
  expect(live().fitBounds).toHaveBeenCalledTimes(2);

  // One place: street level. After an empty day, whatever appears is framed.
  await emit('load');
  await view.set({ places: [], fitKey: 'day:2' });
  expect(text()).toContain(NO_PLACES_MESSAGE);
  expect(markers()).toHaveLength(0);
  expect(live().remove).not.toHaveBeenCalled();
  await view.set({ places: [two], fitKey: 'day:2' });
  expect(live().jumpTo).toHaveBeenLastCalledWith({ center: [-2, 2], zoom: 15 });
  expect(mockMaps).toHaveLength(1);
});

it('has no map while not visible and brings back the view the user left', async () => {
  const view = await show();
  const first = live();
  await act(async () => first.moveTo(10, 20, 7));

  await view.set({ visible: false });
  expect(first.remove).toHaveBeenCalledTimes(1);
  expect(markers()).toHaveLength(0);

  await view.set({});
  expect(mockMaps).toHaveLength(2);
  expect(live().options).toMatchObject({ center: [10, 20], zoom: 7 });
  expect(live().fitBounds).not.toHaveBeenCalled();
  expect(live().jumpTo).not.toHaveBeenCalled();
  expect(markers()).toHaveLength(2);
});

it('frames again on return when the day changed while hidden, and starts hidden with no map', async () => {
  const view = await show({ visible: false });
  expect(mockMaps).toHaveLength(0);
  await view.set({});
  await view.set({ visible: false });
  await view.set({ visible: false, fitKey: 'day:2' });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);
  });
  expect(text()).not.toContain(MAP_MESSAGES.failed);

  await view.set({ fitKey: 'day:2' });
  expect(live().fitBounds).toHaveBeenCalledTimes(1);
});

it('waits for a box with a size, and removes the map when the box has none', async () => {
  size = { width: 0, height: 0 };
  await show();
  expect(mockMaps).toHaveLength(0);

  await resize(600, 400);
  expect(mockMaps).toHaveLength(1);
  await resize(500, 400);
  expect(mockMaps).toHaveLength(1);

  await resize(0, 0);
  expect(live().remove).toHaveBeenCalled();
});

it('removes the map, its observer and its watchdog when it goes', async () => {
  const set = jest.spyOn(globalThis, 'setTimeout');
  const cleared = jest.spyOn(globalThis, 'clearTimeout');
  await show();
  const watchdog = set.mock.results[set.mock.calls.findIndex((c) => c[1] === LOAD_TIMEOUT_MS)];
  const map = live();

  await unmount();
  expect(map.remove).toHaveBeenCalledTimes(1);
  expect(observers.size).toBe(0);
  expect(cleared).toHaveBeenCalledWith(watchdog.value);
});

it('leaves one live map when React mounts twice', async () => {
  await mount(
    <StrictMode>
      <TripMap {...props()} />
    </StrictMode>,
  );
  await settle();
  expect(mockMaps).toHaveLength(2);
  expect(mockMaps.filter((m) => m.remove.mock.calls.length === 0)).toHaveLength(1);
  expect(observers.size).toBe(1);
  expect(markers()).toHaveLength(2);
});

it('says so, without a retry, where the browser cannot draw a map', async () => {
  mockLibrary.refuses = true;
  await show();
  expect(text()).toContain(MAP_MESSAGES.unsupported);
  expect(reload()).toBeUndefined();
});

it('treats a failure before the style as fatal and makes a new map only when asked', async () => {
  await show();
  await emit('error');
  expect(text()).toContain(MAP_MESSAGES.failed);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS * 3);
  });
  expect(mockMaps).toHaveLength(1);

  await click(reload()!);
  await settle();
  expect(mockMaps).toHaveLength(2);
  expect(mockMaps[0].remove).toHaveBeenCalledTimes(1);
  await emit('style.load');
  await emit('load');
  expect(text()).not.toContain(MAP_MESSAGES.failed);
  expect(reload()).toBeUndefined();
});

// Phase 6.8, "failure 360": a failed map, left for the list and come back to.
it('has no map while hidden after a failure, and tries once more when shown again', async () => {
  const view = await show();
  await emit('error');
  expect(text()).toContain(MAP_MESSAGES.failed);
  expect(reload()).toBeTruthy();
  expect(markers()).toHaveLength(2);
  const failed = live();

  await view.set({ visible: false });
  expect(failed.remove).toHaveBeenCalledTimes(1);
  expect(markers()).toHaveLength(0);
  expect(mockMaps).toHaveLength(1);

  await view.set({});
  expect(mockMaps).toHaveLength(2);
  await emit('style.load');
  await emit('load');
  expect(text()).not.toContain(MAP_MESSAGES.failed);
  expect(reload()).toBeUndefined();
  expect(markers()).toHaveLength(2);
});

it('keeps the map when something fails after the style', async () => {
  await show();
  await emit('style.load');
  await emit('error');
  await emit('error');
  await emit('load');
  expect(text()).toContain(MAP_MESSAGES.partial);
  expect(text()).not.toContain(MAP_MESSAGES.failed);
  expect(markers()).toHaveLength(2);
  expect(live().remove).not.toHaveBeenCalled();
  expect(reload()).toBeTruthy();
});

it('keeps a loaded map when a tile fails later, and offers a reload', async () => {
  await show();
  await emit('style.load');
  await emit('load');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);
  });
  expect(text()).not.toContain(MAP_MESSAGES.failed);

  await emit('error');
  expect(text()).toContain(MAP_MESSAGES.partial);
  expect(text()).not.toContain(MAP_MESSAGES.failed);
  expect(markers()).toHaveLength(2);
  expect(live().remove).not.toHaveBeenCalled();

  await click(reload()!);
  await settle();
  expect(mockMaps).toHaveLength(2);
  // The button went; the focus did not fall back to the page.
  expect(document.activeElement).not.toBe(document.body);
});

it('says when the graphics context is lost, and when it returns', async () => {
  await show();
  await emit('style.load');
  await emit('load');
  await emit('webglcontextlost');
  expect(text()).toContain(MAP_MESSAGES.failed);
  expect(reload()).toBeTruthy();
  await emit('webglcontextrestored');
  expect(text()).not.toContain(MAP_MESSAGES.failed);
});

it('does not play down a map that never loaded when something else fails', async () => {
  await show();
  await emit('style.load');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);
  });
  await emit('error');
  expect(text()).toContain(MAP_MESSAGES.failed);
  expect(text()).not.toContain(MAP_MESSAGES.partial);
});

it('keeps anything the renderer throws inside the map', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockLibrary.breaks = true;
  await show();
  expect(text()).toContain(MAP_MESSAGES.failed);

  mockLibrary.breaks = false;
  await click(reload()!);
  await settle();
  expect(markers()).toHaveLength(2);
});

it('reports a map that never loads, and takes it back if it does', async () => {
  await show();
  await emit('style.load');
  await act(async () => {
    await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS);
  });
  expect(text()).toContain(MAP_MESSAGES.failed);
  await emit('load');
  expect(text()).not.toContain(MAP_MESSAGES.failed);
});

it('ignores what a removed map still says', async () => {
  await show();
  const old = live();
  await emit('error');
  await click(reload()!);
  await settle();
  await emit('style.load');
  await emit('load');
  await emit('error', old);
  expect(text()).not.toContain(MAP_MESSAGES.failed);
  expect(text()).not.toContain(MAP_MESSAGES.loading);
});

it('reports a renderer that cannot be loaded and asks again only when told to', async () => {
  mockChunk.fails = true;
  await show();
  expect(text()).toContain(MAP_MESSAGES.failed);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS * 3);
  });
  expect(mockChunk.asked).toBe(1);

  mockChunk.fails = false;
  await click(reload()!);
  await settle();
  expect(mockChunk.asked).toBe(2);
  expect(mockMaps).toHaveLength(1);
});

it('renames the map for assistive technology', async () => {
  const view = await show();
  await view.set({ label: 'Map of another day' });
  expect(live().attributes['aria-label']).toBe('Map of another day');
  // The focus ring of the map is drawn inside its box, which clips.
  expect(live().attributes['data-focus']).toBe('inset');
  expect(mockMaps).toHaveLength(1);
});

describe('route lines', () => {
  const walk = {
    key: 'a>b',
    mode: 'WALK' as const,
    coordinates: [
      [-1, 1],
      [-2, 2],
    ] as [number, number][],
  };
  const drive = { ...walk, key: 'b>c', mode: 'DRIVE' as const };
  const drawn = () => live().sources.get('tripsync-routes')?.data.features ?? [];

  it('are added once the style is there, dashed on foot and solid by car', async () => {
    await show({ lines: [walk, drive] });
    expect(live().addSource).not.toHaveBeenCalled();
    await emit('style.load');

    expect(drawn()).toHaveLength(2);
    expect(live().addSource).toHaveBeenCalledTimes(1);
    const layers = live().addLayer.mock.calls.map(([layer]) => layer);
    expect(layers.map((l) => l.id)).toEqual([
      'tripsync-routes-edge',
      'tripsync-routes-walk',
      'tripsync-routes-drive',
    ]);
    expect(layers.map((l) => l.source)).toEqual(Array(3).fill('tripsync-routes'));
    expect(layers.map((l) => l.filter)).toEqual([
      undefined,
      ['==', ['get', 'mode'], 'WALK'],
      ['==', ['get', 'mode'], 'DRIVE'],
    ]);
    expect(drawn().map((f) => (f as { properties: { mode: string } }).properties.mode)).toEqual([
      'WALK',
      'DRIVE',
    ]);
    expect(layers[1].paint['line-dasharray']).toBeDefined();
    expect(layers[2].paint['line-dasharray']).toBeUndefined();
    // Lines do not move the camera.
    expect(live().fitBounds).toHaveBeenCalledTimes(1);
  });

  const lose = () => act(async () => live().loseContext());
  const restore = () => act(async () => live().restoreContext());

  it.each([
    ['are unchanged', [walk, drive], 2],
    ['changed while it was lost', [walk], 1],
    ['went while it was lost', [], 0],
  ])('are right after a restored context when they %s', async (_, lines, count) => {
    const view = await show({ lines: [walk, drive] });
    await emit('style.load');
    await lose();
    await view.set({ lines });
    // Without a style nothing is added: MapLibre would make an empty one.
    expect(live().addSource).toHaveBeenCalledTimes(1);
    await restore();

    expect(drawn()).toHaveLength(count);
    expect(live().addSource).toHaveBeenCalledTimes(1);
    // And they still follow later changes.
    await view.set({ lines: [drive] });
    expect(drawn()).toHaveLength(1);
    await view.set({ lines: [] });
    expect(drawn()).toHaveLength(0);
    expect(text()).not.toContain(MAP_MESSAGES.failed);
  });

  it('are replaced and emptied on the same map as they change', async () => {
    const view = await show();
    await emit('style.load');
    // Nothing to draw, nothing added.
    expect(live().addSource).not.toHaveBeenCalled();

    await view.set({ lines: [walk] });
    expect(drawn()).toHaveLength(1);
    await view.set({ lines: [walk, drive] });
    expect(drawn()).toHaveLength(2);
    await view.set({ lines: [] });
    expect(drawn()).toHaveLength(0);
    expect(live().addSource).toHaveBeenCalledTimes(1);
    expect(mockMaps).toHaveLength(1);
  });

  it('are drawn again on a map made anew, as they are then', async () => {
    const view = await show({ lines: [walk, drive] });
    await emit('style.load');
    // `set` takes the whole of what differs from the defaults, not a change to the last render.
    await view.set({ lines: [walk, drive], visible: false });
    await view.set({ lines: [drive], visible: false });
    await view.set({ lines: [drive] });
    expect(mockMaps).toHaveLength(2);
    await emit('style.load');
    expect(drawn()).toHaveLength(1);
  });

  it('are not brought back by a map made anew once there are none', async () => {
    const view = await show({ lines: [walk] });
    await emit('style.load');
    await view.set({ lines: [walk], visible: false });
    await view.set({ lines: [], visible: false });
    await view.set({ lines: [] });
    expect(mockMaps).toHaveLength(2);
    await emit('style.load');
    expect(live().addSource).not.toHaveBeenCalled();
  });
});
