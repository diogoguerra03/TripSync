/**
 * The one dynamic import of the map, so that MapLibre is its own chunk. A module of its own because
 * Jest cannot run `import()`: tests replace it.
 */
export const loadCanvas = () => import('./MapLibreCanvas');
