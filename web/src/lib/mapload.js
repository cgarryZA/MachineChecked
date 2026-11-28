// Loads the Map view (components/MapView.svelte, with its drawing code, lib/map/) when it first
// opens, so that a reader who never opens the map does not download it. A served site fetches its
// chunk beside the reader's own script. A one-file bundle (`machinechecked bundle`) carries the
// text of every script in `window.__PROOFLENS_CHUNKS__`, keyed by its path, runs the reader's own
// from a Blob URL (`window.__PROOFLENS_URLS__`), and the chunk is run the same way, its imports of
// other scripts pointed at their Blob URLs so that it shares their modules.

let pending = null;

export function loadMapView() {
  if (!pending) {
    pending = window.__PROOFLENS__ ? fromBundle() : import("../components/MapView.svelte");
    pending.catch(() => { pending = null; });
  }
  return pending;
}

async function fromBundle() {
  const chunks = window.__PROOFLENS_CHUNKS__ || {};
  const key = Object.keys(chunks).find((k) => /(^|\/)MapView-[\w-]+\.js$/.test(k));
  if (!key) throw new Error("This bundle does not carry the map's code.");
  return import(/* @vite-ignore */ bundledUrl(key, chunks));
}

// The Blob URL of a bundled script, made once, after those it imports.
function bundledUrl(key, chunks) {
  const urls = (window.__PROOFLENS_URLS__ ||= {});
  if (urls[key]) return urls[key];
  if (!(key in chunks)) throw new Error(`${key}: not in this bundle`);
  const dir = key.slice(0, key.lastIndexOf("/") + 1);
  const code = chunks[key].replace(/(["'`])\.\/([\w.-]+\.js)\1/g, (m, q, name) =>
    (dir + name in chunks ? q + bundledUrl(dir + name, chunks) + q : m));
  urls[key] = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  return urls[key];
}
