/**
 * The only file that knows MapLibre. Imported lazily by `TripMap.web.tsx`, never on native.
 *
 * One map per mount, and only while it can be seen: when its box has no size (another section of the
 * trip) or the page is not the one in use (`visible`, since the web keeps other tabs of the app laid
 * out behind the current one), it is removed, remembering the camera, and made anew when shown again.
 */
import 'maplibre-gl/dist/maplibre-gl.css';

import * as maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useRef, type RefObject } from 'react';

import { colors } from '@/theme';

import { mapStyleUrl } from './config';
import { boundsOf, toLngLat, type MapEntry, type MapPlace } from './markers';
import { addRouteLines, ROUTE_SOURCE, routeData } from './routeLayers';
import type { TripMapProps } from './types';

export type MapStatus = 'loading' | 'ready' | 'partial' | 'failed' | 'unsupported';
export type MapMemory = {
  camera: { center: [number, number]; zoom: number } | null;
  /** The fit the camera has already had. */
  fittedKey: string | null;
};
export type MapCanvasProps = TripMapProps & {
  memoryRef: RefObject<MapMemory>;
  onStatus: (status: MapStatus) => void;
};

/** A map that has not loaded by then is reported as failed (e.g. its worker never started). */
export const LOAD_TIMEOUT_MS = 20_000;
export const STREET_ZOOM = 15;

// The worker of the installed library, copied into public/ by scripts/map-worker.js.
maplibregl.setWorkerUrl(`/maplibre-gl/maplibre-gl-worker-${maplibregl.getVersion()}.mjs`);

/** The zoom buttons as the app's other targets, 44 px (the library draws them at 29 px). */
export const MAP_CONTROLS_CSS =
  '.maplibregl-ctrl-group button.maplibregl-ctrl-zoom-in,' +
  '.maplibregl-ctrl-group button.maplibregl-ctrl-zoom-out{width:44px;height:44px}';
if (typeof document !== 'undefined' && !document.getElementById('map-controls-css')) {
  const sheet = document.createElement('style');
  sheet.id = 'map-controls-css';
  sheet.textContent = MAP_CONTROLS_CSS;
  document.head.appendChild(sheet);
}

const WHEN: Record<MapEntry['when'], string> = {
  day: '',
  unscheduled: ', unscheduled',
  outside: ', outside the trip dates',
};
export const entryName = (entry: MapEntry) =>
  `${entry.number}. ${entry.title}${entry.completed ? ', completed' : ''}${WHEN[entry.when]}`;

export const markerName = (place: MapPlace) =>
  place.entries.length === 1
    ? entryName(place.entries[0])
    : `${place.entries.length} activities here: ${place.entries.map(entryName).join('; ')}`;

/**
 * Draws a marker. Text goes in as text. Only single style properties are set: MapLibre positions the
 * element with its own `transform`, and may set its opacity.
 */
function paint(element: HTMLElement, place: MapPlace, selectedId: string | null) {
  const selected = place.entries.find((e) => e.activityId === selectedId);
  const shared = place.entries.length > 1;
  const completed = place.entries.every((e) => e.completed);
  const elsewhere = place.entries.every((e) => e.when !== 'day');
  // The button is the 44 px touch target and draws nothing; the disc inside it is what is seen (34 px,
  // 44 px when selected), so that the target is as large as the rest of the app's without a bigger marker.
  let disc = element.querySelector<HTMLElement>(':scope > span[data-disc]');
  if (!disc) {
    disc = document.createElement('span');
    disc.dataset.disc = '';
    element.replaceChildren(disc);
  }
  disc.textContent = selected
    ? String(selected.number)
    : shared
      ? `×${place.entries.length}`
      : String(place.entries[0].number);
  element.setAttribute('aria-label', markerName(place));
  element.setAttribute('aria-pressed', String(Boolean(selected)));
  const frame = element.style;
  frame.width = '44px';
  frame.height = '44px';
  frame.padding = '0';
  frame.border = '0';
  frame.background = 'transparent';
  frame.cursor = 'pointer';
  frame.zIndex = selected ? '2' : completed ? '0' : '1';
  const size = selected ? '44px' : '34px';
  const style = disc.style;
  style.display = 'flex';
  style.alignItems = 'center';
  style.justifyContent = 'center';
  style.boxSizing = 'border-box';
  style.width = size;
  style.height = size;
  // Centred in the 44 px target: 5 px each side for the 34 px disc, none for the 44 px one.
  style.margin = selected ? '0' : '5px';
  style.borderRadius = shared ? '10px' : '50%';
  style.fontWeight = '700';
  style.fontSize = selected ? '16px' : '14px';
  style.borderStyle = elsewhere && !selected ? 'dashed' : 'solid';
  style.borderWidth = selected ? '4px' : '2px';
  style.backgroundColor = selected
    ? colors.surface
    : completed
      ? colors.surfaceMuted
      : colors.primary;
  style.color = selected ? colors.primaryPressed : completed ? colors.muted : colors.onPrimary;
  style.borderColor = selected
    ? colors.primaryPressed
    : completed
      ? colors.borderStrong
      : colors.surface;
  style.boxShadow = '0 1px 4px rgba(16, 34, 43, 0.4)';
}

export function MapLibreCanvas(props: MapCanvasProps) {
  const { places, lines, selectedId, selectionRequest, fitKey, label, visible, memoryRef } = props;
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef(new Map<string, maplibregl.Marker>());
  /** Sources and layers can only be added or changed while a style is there. */
  const styled = useRef(false);
  /** Makes or removes the map as what can be seen changes. */
  const syncRef = useRef(() => {});
  // The latest props, for what MapLibre calls back and for a map made later.
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });

  /** Brings the markers to the places, reusing those that stay. */
  const draw = useCallback(() => {
    const instance = map.current;
    if (!instance) return;
    const { places: wanted, selectedId: chosen } = latest.current;
    const keys = new Set(wanted.map((p) => p.key));
    for (const [key, marker] of markers.current) {
      if (!keys.has(key)) {
        marker.remove();
        markers.current.delete(key);
      }
    }
    for (const place of wanted) {
      const known = markers.current.get(place.key);
      if (known) {
        paint(known.getElement(), place, chosen);
        continue;
      }
      const element = document.createElement('button');
      element.type = 'button';
      element.dataset.place = place.key;
      element.addEventListener('click', () => latest.current.onPressPlace(place.key));
      paint(element, place, chosen);
      markers.current.set(
        place.key,
        new maplibregl.Marker({ element }).setLngLat(toLngLat(place)).addTo(instance),
      );
    }
  }, []);

  /** Brings the route lines to the ones given; with none, whatever was drawn is emptied. */
  const drawLines = useCallback(() => {
    const instance = map.current;
    if (!instance || !styled.current) return;
    const lines = latest.current.lines ?? [];
    // Asked of the map: a style restored after a lost graphics context brings ours back with it.
    const source = instance.getSource<maplibregl.GeoJSONSource>(ROUTE_SOURCE);
    if (source) source.setData(routeData(lines));
    else if (lines.length > 0) addRouteLines(instance, lines);
  }, []);

  /** Frames the places once per `fitKey`: a deliberate pan or zoom is not undone afterwards. */
  const fit = useCallback(() => {
    const instance = map.current;
    if (!instance) return;
    const { places: wanted, fitKey: key } = latest.current;
    if (wanted.length === 0) {
      // Whatever appears next is framed.
      memoryRef.current.fittedKey = null;
      return;
    }
    if (memoryRef.current.fittedKey === key) return;
    memoryRef.current.fittedKey = key;
    if (wanted.length === 1) {
      instance.jumpTo({ center: toLngLat(wanted[0]), zoom: STREET_ZOOM });
      return;
    }
    const box = instance.getContainer();
    // A padding wider than the map cannot be fitted.
    const padding = Math.min(56, Math.floor(Math.min(box.clientWidth, box.clientHeight) / 6));
    instance.fitBounds(boundsOf(wanted)!, { padding, maxZoom: STREET_ZOOM, duration: 0 });
  }, [memoryRef]);

  useEffect(() => {
    const box = host.current!;
    const owned = markers.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refused = false;

    function destroy() {
      clearTimeout(timer);
      owned.forEach((marker) => marker.remove());
      owned.clear();
      const instance = map.current;
      map.current = null;
      styled.current = false;
      instance?.remove();
    }

    function create() {
      const { places: first, label: name } = latest.current;
      const start =
        memoryRef.current.camera ?? (first[0] && { center: toLngLat(first[0]), zoom: STREET_ZOOM });
      let instance: maplibregl.Map;
      try {
        instance = new maplibregl.Map({
          container: box,
          style: mapStyleUrl(),
          ...start,
          // The credits of the style's own sources, always written out.
          attributionControl: { compact: false },
          // The wheel and one finger keep scrolling the page: Ctrl + wheel and two fingers move it.
          cooperativeGestures: true,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          locale: { 'Map.Title': name },
        });
      } catch {
        // No WebGL 2, most likely. What was half built goes.
        refused = true;
        box.replaceChildren();
        latest.current.onStatus('unsupported');
        return;
      }
      map.current = instance;
      // The map's box clips: its focus ring has to be drawn inside it.
      instance.getCanvas().setAttribute('data-focus', 'inset');
      let loaded = false;
      let incomplete = false;
      let timedOut = false;
      // Nothing is reported for a map that has been removed.
      const report = (status: MapStatus) => {
        if (map.current === instance) latest.current.onStatus(status);
      };
      report('loading');
      instance.touchZoomRotate.disableRotation();
      instance.keyboard.disableRotation();
      instance.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      instance.on('style.load', () => {
        if (map.current !== instance) return;
        styled.current = true;
        drawLines();
      });
      instance.on('load', () => {
        loaded = true;
        clearTimeout(timer);
        report(incomplete ? 'partial' : 'ready');
      });
      // Without the style there is no map; after it, a tile or a font that fails leaves one.
      instance.on('error', () => {
        if (!styled.current) report('failed');
        else if (!incomplete && !timedOut) {
          incomplete = true;
          report('partial');
        }
      });
      // A graphics context that is lost leaves a blank box until, if ever, it comes back.
      instance.on('webglcontextlost', () => {
        // The style goes with it; `style.load` says when there is one again.
        styled.current = false;
        report('failed');
      });
      instance.on('webglcontextrestored', () => report('ready'));
      instance.on('moveend', () => {
        const { lng, lat } = instance.getCenter();
        memoryRef.current.camera = { center: [lng, lat], zoom: instance.getZoom() };
      });
      timer = setTimeout(() => {
        if (loaded) return;
        timedOut = true;
        report('failed');
      }, LOAD_TIMEOUT_MS);
      draw();
      fit();
    }

    /** A map only where it can be seen. */
    function sync() {
      const shown = latest.current.visible && box.clientWidth > 0 && box.clientHeight > 0;
      if (shown && !map.current && !refused) create();
      else if (!shown && map.current) destroy();
    }

    syncRef.current = sync;
    const observer = new ResizeObserver(sync);
    observer.observe(box);
    sync();
    return () => {
      observer.disconnect();
      syncRef.current = () => {};
      destroy();
    };
  }, [draw, drawLines, fit, memoryRef]);

  useEffect(() => {
    syncRef.current();
  }, [visible]);

  useEffect(() => {
    drawLines();
  }, [lines, drawLines]);

  useEffect(() => {
    draw();
    fit();
  }, [places, selectedId, fitKey, draw, fit]);

  // A selection made outside the map is brought into view; one already in view moves nothing.
  useEffect(() => {
    const instance = map.current;
    const place = latest.current.places.find((p) =>
      p.entries.some((e) => e.activityId === selectedId),
    );
    if (!instance || !place) return;
    const [longitude, latitude] = toLngLat(place);
    // The copy of the world nearest to what is shown.
    const turns = Math.round((instance.getCenter().lng - longitude) / 360);
    const target: [number, number] = [longitude + turns * 360, latitude];
    const point = instance.project(target);
    const box = instance.getContainer();
    const seen =
      point.x >= 0 && point.y >= 0 && point.x <= box.clientWidth && point.y <= box.clientHeight;
    if (!seen) instance.easeTo({ center: target });
  }, [selectedId, selectionRequest]);

  useEffect(() => {
    map.current?.getCanvas().setAttribute('aria-label', label);
  }, [label]);

  // MapLibre owns this element: React never renders anything inside it.
  return <div ref={host} data-testid="map-host" style={{ width: '100%', height: '100%' }} />;
}
