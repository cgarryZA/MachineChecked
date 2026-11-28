// The map's own chunk: the atlas model, the colours and the drawing. It imports nothing outside
// lib/map/, so that it is a file of its own, fetched only when the Map view opens, and so that a
// one-file bundle can carry it as text (lib/mapload.js).

export { Atlas, AtlasText, AtlasError, shortName } from "./atlas.js";
export { createScene, NoWebGL } from "./scene.js";
export { webglAvailable } from "./gl.js";
export { clusterPalette, rampStops, ramp, css } from "./colours.js";
