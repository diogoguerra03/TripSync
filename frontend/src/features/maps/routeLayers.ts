/** The route lines of the map: their data and their layers. Types only from MapLibre. */
import type {
  GeoJSONSourceSpecification,
  LayerSpecification,
  Map as MapLibreMap,
} from 'maplibre-gl';

import { colors } from '@/theme';

import type { MapLine } from './types';

export const ROUTE_SOURCE = 'tripsync-routes';

/** Longitudes carry on past 180, so that a line over the antimeridian does not cross the world. */
function unwrapped(coordinates: MapLine['coordinates']): [number, number][] {
  let previous: number | null = null;
  return coordinates.map(([longitude, latitude]) => {
    const near: number =
      previous === null ? longitude : longitude + 360 * Math.round((previous - longitude) / 360);
    previous = near;
    return [near, latitude];
  });
}

export function routeData(lines: readonly MapLine[]) {
  return {
    type: 'FeatureCollection' as const,
    features: lines.map((line) => ({
      type: 'Feature' as const,
      properties: { key: line.key, mode: line.mode },
      geometry: { type: 'LineString' as const, coordinates: unwrapped(line.coordinates) },
    })),
  };
}

const round = { 'line-join': 'round', 'line-cap': 'round' } as const;

/** A light edge under every line; on foot dashed, by car solid: told apart without colour. */
export const ROUTE_LAYERS: LayerSpecification[] = [
  {
    id: `${ROUTE_SOURCE}-edge`,
    type: 'line',
    source: ROUTE_SOURCE,
    layout: round,
    paint: { 'line-color': colors.surface, 'line-width': 8 },
  },
  {
    id: `${ROUTE_SOURCE}-walk`,
    type: 'line',
    source: ROUTE_SOURCE,
    filter: ['==', ['get', 'mode'], 'WALK'],
    layout: { 'line-join': 'round' },
    paint: { 'line-color': colors.primaryPressed, 'line-width': 4, 'line-dasharray': [1.5, 1] },
  },
  {
    id: `${ROUTE_SOURCE}-drive`,
    type: 'line',
    source: ROUTE_SOURCE,
    filter: ['==', ['get', 'mode'], 'DRIVE'],
    layout: round,
    paint: { 'line-color': colors.primary, 'line-width': 4 },
  },
];

export function addRouteLines(map: MapLibreMap, lines: readonly MapLine[]): void {
  const source: GeoJSONSourceSpecification = { type: 'geojson', data: routeData(lines) };
  map.addSource(ROUTE_SOURCE, source);
  ROUTE_LAYERS.forEach((layer) => map.addLayer(layer));
}
