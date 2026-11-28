// Loads the map's chunk (lib/map/atlasmap.js) when the Map view first opens. A served site
// fetches it beside the reader's own script; a one-file bundle (`machinechecked bundle`) carries
// its text in `window.__PROOFLENS_CHUNKS__`, keyed by its path, and it is run from memory.

let pending = null;

export function loadMapCode() {
  if (!pending) {
    pending = load();
    pending.catch(() => { pending = null; });
  }
  return pending;
}

async function load() {
  const chunks = window.__PROOFLENS_CHUNKS__;
  if (window.__PROOFLENS__) {
    const key = chunks && Object.keys(chunks).find((k) => /(^|\/)atlasmap-[\w-]+\.js$/.test(k));
    if (!key) throw new Error("This bundle does not carry the map's code.");
    const url = URL.createObjectURL(new Blob([chunks[key]], { type: "text/javascript" }));
    try {
      return await import(/* @vite-ignore */ url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return import("./map/atlasmap.js");
}
