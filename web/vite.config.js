import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { readFileSync } from "node:fs";

// The site is static and served from any path, so every asset URL is relative. It is built into
// the Python package, which ships it: users of `prooflens` need no Node. KaTeX's .woff and .ttf
// fonts are dropped; every browser that runs the app loads the .woff2 listed first.
// The Map view's drawing code (src/lib/map/) is a chunk of its own, fetched when the view opens:
// it must import nothing (a one-file bundle runs it from text, lib/mapload.js), and the reader's
// first load must not hold it. What the view adds to the first load (its Svelte components and
// the loader) is held to MAP_FIRST_LOAD bytes of code before minification; the build fails
// beyond either rule.
export const MAP_FIRST_LOAD = 48_000;
function mapChunk() {
  return {
    name: "map-chunk",
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((c) => c.type === "chunk");
      const map = chunks.filter((c) => c.name === "atlasmap");
      if (map.length !== 1) throw new Error(`the map's code must be one chunk, found ${map.length}`);
      if (map[0].imports.length || map[0].dynamicImports.length) throw new Error(`the map's chunk imports ${[...map[0].imports, ...map[0].dynamicImports].join(", ")}`);
      const entry = chunks.find((c) => c.isEntry);
      const ids = Object.keys(entry.modules);
      const inside = ids.filter((id) => /\/src\/lib\/map\//.test(id));
      if (inside.length) throw new Error(`the reader's first load holds the map's code: ${inside.join(", ")}`);
      const added = ids.filter((id) => /\/src\/(components\/Map\w*\.svelte|lib\/mapload\.js)/.test(id))
        .reduce((s, id) => s + entry.modules[id].renderedLength, 0);
      console.log(`map: ${added} bytes of the first load's code; its chunk ${map[0].code.length} bytes`);
      if (added > MAP_FIRST_LOAD) throw new Error(`the Map view adds ${added} bytes to the first load, over its ${MAP_FIRST_LOAD}`);
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [
    // An accessibility warning fails the build, so that a new one cannot hide among others.
    svelte({
      onwarn(warning, warn) {
        if (warning.code?.startsWith("a11y")) throw new Error(`${warning.filename}:${warning.start?.line}: ${warning.message}`);
        warn(warning);
      },
    }),
    {
      name: "woff2-only",
      generateBundle(_, bundle) {
        for (const k of Object.keys(bundle)) if (/\.(woff|ttf)$/.test(k)) delete bundle[k];
      },
    },
    mapChunk(),
    {
      // The colour and type variables also ship as theme.css, unhashed, for the website's pages.
      name: "theme-css",
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "theme.css", source: readFileSync("src/theme.css", "utf8") });
      },
    },
  ],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2000,
    outDir: "../engine/python/prooflens/web",
    emptyOutDir: true,
  },
});
