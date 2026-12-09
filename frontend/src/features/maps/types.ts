import type { MapPlace } from './markers';

/** A calculated route to draw, longitude first. */
export type MapLine = { key: string; mode: 'WALK' | 'DRIVE'; coordinates: [number, number][] };

/** What a map renderer takes. The web draws it with MapLibre; native has no renderer yet. */
export type TripMapProps = {
  places: MapPlace[];
  /** Routes between places. They never move the camera. */
  lines?: MapLine[];
  /** The activity to highlight, if any. */
  selectedId: string | null;
  /** Counts the choices made outside the map: each brings the selection into view again. */
  selectionRequest: number;
  /** A marker was activated (it can stand for several activities). */
  onPressPlace: (key: string) => void;
  /** The camera is fitted to the places when this changes, and left alone otherwise. */
  fitKey: string;
  /** How tall the map is drawn. */
  height: number;
  /** Names the map for assistive technology. */
  label: string;
  /**
   * The page holding the map is the one in use (its own dialogs may be over it). While false no map
   * exists; the camera is remembered.
   */
  visible: boolean;
  /** What to say when there is nothing to draw, if more is known than "no locations". */
  emptyMessage?: string;
};
