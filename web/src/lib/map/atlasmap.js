// The model of the map's table: the atlas document, its parts and its text. It ships in the Map
// view's chunk, fetched only when the view opens (lib/mapload.js).

export { Atlas, AtlasText, AtlasError, shortName, mapMismatch } from "./atlas.js";
export { Parts } from "./parts.js";
