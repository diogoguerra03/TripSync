import type { MapPlace } from './markers';

/** What a map renderer takes. The web draws it with MapLibre; native has no renderer yet. */
export type TripMapProps = {
  places: MapPlace[];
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
};
